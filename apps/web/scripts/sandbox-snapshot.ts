// `node scripts/sandbox-snapshot.ts [--ref <git sha>]`: builds the Vercel Sandbox snapshot checks run in, and prints its
// id (SANDBOX_SNAPSHOT_ID) and the Chromium binary inside it (STANDARDS_CHROMIUM for the sandbox).
//
// The owner runs it, from apps/web, with Vercel credentials: VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID, or a
// VERCEL_OIDC_TOKEN from `vercel env pull`. It boots the default image (vercel/sandbox/universal: Ubuntu, with Bun and
// passwordless sudo), installs Bun if missing, gh, Chromium with its system libraries, Claude Code (`claude -p` judges
// the AI checks), gitleaks (secrets-history), pnpm and yarn through corepack (a repo's install), and the engine at --ref
// in /opt/just-standards, and vnu (the Nu Html Checker, html-valid) with a Java runtime; smoke-tests them; then snapshots
// the sandbox, which stops it. The snapshot never expires. It is built in SANDBOX_REGION (iad1 when unset): a snapshot
// boots only in its own region, so the app's SANDBOX_REGION must match.
// Node (24+, which runs TypeScript), not Bun: the SDK needs Node's undici, which Bun replaces with one it can't load.
import { parseArgs } from 'node:util'
import { type Command, Sandbox } from '@vercel/sandbox'
import { z } from 'zod'

const ENGINE_DIR = '/opt/just-standards'
/** gitleaks, pinned with its release's SHA-256 per architecture: secrets-history scans a repo's history with it. */
const GITLEAKS = '8.30.1'
const GITLEAKS_SHA256 = {
  x64: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  arm64: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
}
const BROWSERS_DIR = '/opt/ms-playwright'
/**
 * vnu, the Nu Html Checker html-valid runs locally instead of the rate-limited public service: the vnu-jar npm package at
 * this version, checked against its registry integrity (SHA-512) before it is unpacked. Java 11 or newer runs it.
 */
const VNU = '26.11.28'
const VNU_SHA512 = 'Y45W9C1/HXmfPIxBEh2fY+H5sJMUmwrF5qFxB2AzFTWO8Nj1mOy4lBT8zcB2WpeUvJolQoXGexsgi//n+benPA=='
const VNU_DIR = '/opt/vnu'
const REPO = 'https://github.com/justAnArthur/just-standards'

const Env = z.object({
  VERCEL_TOKEN: z.string().optional(),
  VERCEL_TEAM_ID: z.string().optional(),
  VERCEL_PROJECT_ID: z.string().optional(),
  /** The region the snapshot lives in: the app's SANDBOX_REGION, where its sandboxes boot. */
  SANDBOX_REGION: z
    .string()
    .regex(/^[a-z]{3}\d$/)
    .default('iad1'),
})
const e = Env.parse(process.env)
const credentials =
  e.VERCEL_TOKEN && e.VERCEL_TEAM_ID && e.VERCEL_PROJECT_ID ? { token: e.VERCEL_TOKEN, teamId: e.VERCEL_TEAM_ID, projectId: e.VERCEL_PROJECT_ID } : {}

const { values } = parseArgs({ options: { ref: { type: 'string', default: 'main' } } })
const ref = values.ref ?? 'main'
if (!/^[\w./-]+$/.test(ref)) throw new Error(`not a git ref: ${ref}`)

/** Runs a bash script in the sandbox, printing its output; fails on a non-zero exit. Returns its stdout. */
async function sh(sandbox: Sandbox, title: string, script: string, sudo = false): Promise<string> {
  console.log(`\n== ${title}`)
  const command: Command = await sandbox.runCommand({ cmd: 'bash', args: ['-euo', 'pipefail', '-c', script], sudo, detached: true })
  let stdout = ''
  for await (const log of command.logs()) {
    if (log.stream === 'stdout') stdout += log.data
    ;(log.stream === 'stdout' ? process.stdout : process.stderr).write(log.data)
  }
  const done = await command.wait()
  if (done.exitCode !== 0) throw new Error(`${title}: exit ${done.exitCode}`)
  return stdout.trim()
}

const sandbox = await Sandbox.create({ timeout: 45 * 60_000, resources: { vcpus: 4 }, region: e.SANDBOX_REGION, ...credentials })
console.log(`sandbox ${sandbox.name} in ${sandbox.region}`)
try {
  await sh(
    sandbox,
    'Bun',
    `command -v bun >/dev/null || (curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash)
     bun="$(command -v bun)"; [ "$bun" = /usr/local/bin/bun ] || ln -sf "$bun" /usr/local/bin/bun
     /usr/local/bin/bun --version`,
    true,
  )

  await sh(
    sandbox,
    'gh',
    `if ! command -v gh >/dev/null; then
       mkdir -p -m 755 /etc/apt/keyrings
       curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
       chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
       echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
       apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q gh
     fi
     gh --version`,
    true,
  )

  // Claude Code's own installer puts it in the user's ~/.local/bin; linked onto every PATH. It signs in with
  // CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY, which a run passes in: none is kept in the snapshot.
  await sh(
    sandbox,
    'Claude Code',
    `command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash
     claude="$(command -v claude || echo "$HOME/.local/bin/claude")"
     sudo ln -sf "$(readlink -f "$claude")" /usr/local/bin/claude
     /usr/local/bin/claude --version`,
  )

  await sh(
    sandbox,
    'gitleaks',
    // Always this version, checked against its checksum before it is unpacked: an image's own gitleaks isn't used.
    `case "$(uname -m)" in
       x86_64) arch=x64 sum=${GITLEAKS_SHA256.x64} ;;
       aarch64) arch=arm64 sum=${GITLEAKS_SHA256.arm64} ;;
       *) echo "no gitleaks for $(uname -m)" >&2; exit 1 ;;
     esac
     tarball="$(mktemp)"
     curl -fsSL -o "$tarball" "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS}/gitleaks_${GITLEAKS}_linux_$arch.tar.gz"
     echo "$sum  $tarball" | sha256sum -c -
     tar -xzf "$tarball" -C /usr/local/bin gitleaks && rm -f "$tarball"
     version="$(/usr/local/bin/gitleaks version)"
     case "$version" in *${GITLEAKS}*) echo "gitleaks $version" ;; *) echo "gitleaks says $version, not ${GITLEAKS}" >&2; exit 1 ;; esac`,
    true,
  )

  // vnu-jar's own registry tarball, checked against its integrity; `vnu` on the PATH is what html-valid looks for.
  await sh(
    sandbox,
    'vnu',
    `if ! java -version 2>&1 | grep -qE 'version "(1[1-9]|[2-9][0-9])'; then
       if command -v apt-get >/dev/null; then apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q openjdk-21-jre-headless
       else dnf install -y -q java-21-amazon-corretto-headless; fi
     fi
     tarball="$(mktemp)"
     curl -fsSL -o "$tarball" "https://registry.npmjs.org/vnu-jar/-/vnu-jar-${VNU}.tgz"
     sum="$(openssl dgst -sha512 -binary "$tarball" | base64 -w0)"
     [ "$sum" = "${VNU_SHA512}" ] || { echo "vnu-jar ${VNU}: integrity $sum, expected ${VNU_SHA512}" >&2; exit 1; }
     mkdir -p ${VNU_DIR} && tar -xzf "$tarball" -C ${VNU_DIR} --strip-components 3 package/build/dist/vnu.jar && rm -f "$tarball"
     chmod a+r ${VNU_DIR}/vnu.jar
     printf '#!/bin/sh\nexec java -jar ${VNU_DIR}/vnu.jar "$@"\n' > /usr/local/bin/vnu && chmod a+rx /usr/local/bin/vnu
     /usr/local/bin/vnu --version`,
    true,
  )

  // A repo's install uses its own package manager: pnpm and yarn at the version its packageManager names.
  await sh(sandbox, 'corepack', 'command -v corepack >/dev/null || npm install -g corepack; corepack enable && corepack --version', true)

  // apps/ is the web app: the engine needs none of it, and its dependencies are large.
  const user = await sh(sandbox, 'the default user', 'id -un')
  await sh(sandbox, 'engine folder', `mkdir -p ${ENGINE_DIR} ${BROWSERS_DIR} && chown ${user} ${ENGINE_DIR} ${BROWSERS_DIR}`, true)
  await sh(
    sandbox,
    `engine at ${ref}`,
    `git clone -q ${REPO} ${ENGINE_DIR}
     cd ${ENGINE_DIR} && git checkout -q ${ref} && git log -1 --format='%H %s'
     rm -rf apps && bun install --production`,
  )

  // The engine's own playwright-core installs the Chromium revision it drives; --with-deps adds the system libraries.
  await sh(
    sandbox,
    'Chromium',
    `cd ${ENGINE_DIR} && PLAYWRIGHT_BROWSERS_PATH=${BROWSERS_DIR} /usr/local/bin/bun node_modules/playwright-core/cli.js install --with-deps chromium
     chmod -R a+rX ${BROWSERS_DIR}`,
    true,
  )
  const chromium = await sh(sandbox, 'Chromium binary', `find ${BROWSERS_DIR} -type f -name chrome -path '*/chromium-*' | head -1`)
  if (!chromium) throw new Error(`no chrome binary under ${BROWSERS_DIR}`)

  await sh(
    sandbox,
    'smoke test',
    `bun ${ENGINE_DIR}/engine/cli/standards.ts --help | head -3
     command -v gitleaks
     printf '<!doctype html><html lang="en"><title>t</title><center>x</center></html>' > /tmp/vnu-smoke.html
     vnu --format json --stdout --exit-zero-always /tmp/vnu-smoke.html | grep -q 'center' && echo 'vnu reports errors' && rm -f /tmp/vnu-smoke.html
     mkdir -p /tmp/smoke/businesses && STANDARDS_WORKSPACE=/tmp/smoke bun ${ENGINE_DIR}/engine/cli/standards.ts validate --json | tail -3
     cd ${ENGINE_DIR} && bun -e "import { chromium } from 'playwright-core'; const b = await chromium.launch({ executablePath: '${chromium}' }); console.log('chromium', b.version()); await b.close()"
     rm -rf /tmp/smoke`,
  )

  console.log('\n== snapshot (stops the sandbox)')
  const snapshot = await sandbox.snapshot({ expiration: 0 })
  // The snapshot is what's kept; the sandbox it was taken from isn't needed any more.
  await sandbox.delete().catch(() => undefined)
  console.log(`\nSANDBOX_SNAPSHOT_ID=${snapshot.snapshotId}`)
  console.log(`SANDBOX_CHROMIUM=${chromium}`)
  console.log(`SANDBOX_REGION=${sandbox.region}`)
} catch (error) {
  await sandbox.stop().catch(() => undefined)
  throw error
}
