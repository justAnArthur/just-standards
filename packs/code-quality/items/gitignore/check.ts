import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Context, hostEnv, type Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { manifestsOf, NESTED_SKIP } from 'just-standards/sdk/lockfiles'

const SHOWN = 6

/** A probe: a path that must be ignored, and what it stands for. One of `any` is enough. */
interface Probe {
  what: string
  any: string[]
}

/** A build script that only runs its workspace packages' builds (turbo, nx, lerna, a filtered or recursive run): no output of its own. */
export const DELEGATES =
  /^\s*(turbo( run)? build\b|nx (run-many|affected|build)\b|lerna run build\b|bun (run )?--filter\b|bun --filter\b|pnpm (-r|--recursive|--filter|-F)\b|yarn workspaces (foreach|run)\b|npm run build (--workspaces|-ws)\b)/

/** Output folders a build script may name besides dist/, build/ and out/: Nitro's .output, a library's lib. */
const NAMED_OUTPUTS = ['.output', 'lib']

/**
 * What each app folder must ignore: env files, dependencies, and the build output of its tools. A JavaScript GitHub
 * Action (action.yml beside the manifest) commits its dist/ by design, and a build that only delegates has no output.
 */
export function probesFor(
  dir: string,
  manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> } | undefined,
  files: string[] = [],
) {
  const at = (path: string) => (dir ? `${dir}/${path}` : path)
  const where = dir ? ` in ${dir}` : ''
  const probes: Probe[] = [
    { what: `.env${where}`, any: [at('.env')] },
    { what: `.env.local${where}`, any: [at('.env.local')] },
    { what: `.env.production${where}`, any: [at('.env.production')] },
  ]
  if (!manifest) return probes
  probes.push({ what: `node_modules/${where}`, any: [at('node_modules/x/index.js')] })
  const deps = { ...manifest.dependencies, ...manifest.devDependencies }
  const build = manifest.scripts?.build
  const action = files.includes(at('action.yml')) || files.includes(at('action.yaml'))
  if (deps.next) probes.push({ what: `.next/${where}`, any: [at('.next/build-manifest.json')] })
  else if (build && !action && !DELEGATES.test(build)) {
    const named = NAMED_OUTPUTS.filter(folder => new RegExp(`(^|[\\s=/'"])${folder.replace('.', '\\.')}(/|\\b|$)`).test(build))
    const folders = ['dist', 'build', 'out', ...named]
    probes.push({ what: `the build output${where} (${folders.map(f => `${f}/`).join(', ')})`, any: folders.map(folder => at(`${folder}/index.js`)) })
  }
  return probes
}

const git = (cwd: string, args: string[], stdin?: string) => {
  const ran = Bun.spawnSync(['git', '-c', 'core.excludesFile=/dev/null', ...args], {
    cwd,
    env: hostEnv(),
    stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin),
  })
  return ran.stdout.toString()
}

/** `.gitignore` keeps env files, dependencies and build output out of the repo, at the root and in each app; none of them is tracked. */
export default async function gitignore(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const ignores = co.files.filter(path => /(^|\/)\.gitignore$/.test(path) && !NESTED_SKIP.test(path))
  if (!ignores.includes('.gitignore')) return { state: 'fail', evidence: `${co.where} has no .gitignore at its root` }

  const manifests = await manifestsOf(co)
  const byDir = new Map(manifests.map(m => [dirname(m.path) === '.' ? '' : dirname(m.path), m]))
  const dirs = new Set(['', ...byDir.keys()])
  const probes = [...dirs].flatMap(dir => probesFor(dir, byDir.get(dir) as Parameters<typeof probesFor>[1], co.files))

  // The repo's ignore files, alone in an empty repo: only what they say counts (not the user's global excludes).
  const scratch = await mkdtemp(join(tmpdir(), 'standards-gitignore-'))
  try {
    git(scratch, ['init', '-q'])
    for (const path of ignores) await Bun.write(join(scratch, path), (await co.read(path)) ?? '')
    const paths = probes.flatMap(probe => probe.any)
    const ignored = new Set(
      git(scratch, ['check-ignore', '--no-index', '--stdin'], `${paths.join('\n')}\n`)
        .split('\n')
        .filter(Boolean),
    )
    const missing = probes.filter(probe => !probe.any.some(path => ignored.has(path))).map(probe => probe.what)
    const tracked = co.files.filter(path => /(^|\/)(node_modules|\.next)\//.test(path))
    const problems = [
      ...missing.map(what => `${what} is not ignored`),
      ...(tracked.length ? [`${tracked.length} files of node_modules/ or .next/ are tracked (${listed(tracked, 2, ', ')})`] : []),
    ]
    if (problems.length) return { state: 'fail', evidence: `${listed(ignores, 3, ', ')} of ${co.where}: ${listed(problems, SHOWN)}` }
    return {
      state: 'pass',
      evidence: `${listed(ignores, 3, ', ')} ignore env files, dependencies and build output in ${dirs.size} folders of ${co.where}, and none is tracked`,
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
