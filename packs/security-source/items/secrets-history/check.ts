import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Context, expandHome, type Outcome, run, which } from 'just-standards/sdk'
import { exec, listed } from 'just-standards/sdk/exec'

const TIMEOUT_MS = 10 * 60_000
const SHOWN = 8

/** One finding of gitleaks' JSON report. `Secret` and `Match` are never read: they hold the value (redacted with `--redact`). */
export interface Leak {
  RuleID: string
  File: string
  StartLine: number
  Commit?: string
  /** `commit:file:rule:line`, as a .gitleaksignore lists it. */
  Fingerprint?: string
}

/** gitleaks' own rules, whatever the repo's .gitleaks.toml says: a repo's allowlist can't silence its own scan. */
export const DEFAULT_CONFIG = '[extend]\nuseDefault = true\n'

/** The fingerprints a .gitleaksignore lists (`commit:file:rule:line`, or `file:rule:line`), comments and blanks left out. */
export const ignoredIn = (text: string) =>
  new Set(
    text
      .split('\n')
      .map(line => line.replace(/#.*$/, '').trim())
      .filter(Boolean),
  )

/** Whether the repo's ignore file lists the finding, with its commit or without. */
export const isIgnored = (leak: Leak, ignored: Set<string>) =>
  !!leak.Fingerprint && (ignored.has(leak.Fingerprint) || ignored.has(leak.Fingerprint.split(':').slice(1).join(':')))

/**
 * Rules whose bare form is indistinguishable from a git commit hash: gitleaks' `sourcegraph-access-token` also matches
 * any 40-hex string (Sourcegraph's legacy token format), so a SHA cited in a comment (`popover.tsx @ <sha>`) is a
 * finding. Only the `sgp_` form is a token Sourcegraph still issues; a line without it is counted as a hash.
 */
const HASH_LIKE: Record<string, RegExp> = { 'sourcegraph-access-token': /sgp_/ }

/** Whether a finding is only a commit hash, read from the commit itself (never printed). */
async function hashOnly(leak: Leak, root: string) {
  const real = HASH_LIKE[leak.RuleID]
  if (!real || !leak.Commit) return false
  const shown = await run(['git', 'show', '--end-of-options', `${leak.Commit}:${leak.File}`], root)
  const line = shown.ok ? shown.stdout.split('\n')[leak.StartLine - 1] : undefined
  return line !== undefined && !real.test(line)
}

/** A setting assigned nothing: `KEY=`, `KEY=""`, `key: ''`. */
const EMPTY_VALUE = /^\s*(?:export\s+)?[\w.-]+\s*(?:=|:)\s*(?:""|''|``)?\s*,?\s*$/
/** The next setting's name: `BREVO_API_KEY=`, `export TOKEN=`, `"key":`. */
const NEXT_NAME = /^\s*(?:export\s+)?["']?[A-Za-z_][\w.-]*["']?\s*(?:=|:)/

/**
 * gitleaks' generic-api-key lets the space before a value run over a line break: an empty `RECAPTCHA_SECRET_KEY=""`
 * takes the next line's `BREVO_API_KEY` for its secret. A finding on an empty setting followed by another setting's name
 * is that, not a secret; a value on the next line that is a secret is found on its own line.
 */
export async function acrossLines(leak: Leak, root: string) {
  if (leak.RuleID !== 'generic-api-key' || !leak.Commit) return false
  const shown = await run(['git', 'show', '--end-of-options', `${leak.Commit}:${leak.File}`], root)
  if (!shown.ok) return false
  const lines = shown.stdout.split('\n')
  const line = lines[leak.StartLine - 1]
  const next = lines[leak.StartLine]
  return line !== undefined && next !== undefined && EMPTY_VALUE.test(line) && NEXT_NAME.test(next)
}

/** `aws-access-token in config/prod.env:3 (commit 1a2b3c4)`: where it is, never what it is. */
export const describe = (leak: Leak, prefix = '') =>
  `${leak.RuleID} in ${leak.File.slice(prefix.length)}:${leak.StartLine}${leak.Commit ? ` (commit ${leak.Commit.slice(0, 7)})` : ''}`

/** The subcommand that scans history (`git` from gitleaks 8.19, `detect` before it), over every branch and tag, not only HEAD. */
export function scanArgs(version: string, root: string) {
  const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number)
  return [...(major > 8 || (major === 8 && minor >= 19) ? ['git', root] : ['detect', '--source', root]), '--log-opts=--all']
}

/** No secret in any commit of the repo's history, by gitleaks. */
export default async function secretsHistory({ asset }: Context): Promise<Outcome> {
  if (!asset.path) return { state: 'error', evidence: `gitleaks reads the history of a local checkout: give asset ${asset.id} a path` }
  const gitleaks = which('gitleaks')
  if (!gitleaks)
    return {
      state: 'error',
      evidence: 'gitleaks is not installed (brew install gitleaks, or https://github.com/gitleaks/gitleaks#installing); nothing was scanned',
    }
  const dir = expandHome(asset.path)
  const top = await run(['git', 'rev-parse', '--show-toplevel', '--show-prefix'], dir)
  if (!top.ok) return { state: 'error', evidence: `${dir} is not a git checkout` }
  const [root = dir, prefix = ''] = top.stdout.split('\n')

  const version = (await run([gitleaks, 'version'])).stdout.trim()
  const out = await mkdtemp(join(tmpdir(), 'standards-gitleaks-'))
  try {
    const report = join(out, 'report.json')
    // gitleaks reads the scanned folder's .gitleaks.toml and .gitleaksignore itself: it scans a bare mirror (every
    // ref, no working tree) with its default rules and an empty ignore folder, and the repo's ignores are named below.
    const mirror = join(out, 'mirror.git')
    const empty = join(out, 'empty')
    const cloned = await run(['git', 'clone', '--quiet', '--mirror', '--end-of-options', root, mirror])
    if (!cloned.ok) return { state: 'error', evidence: `couldn't mirror ${root} to scan it: ${cloned.stderr.split('\n').at(-1)}` }
    await Bun.write(join(empty, '.keep'), '')
    await Bun.write(join(out, 'gitleaks.toml'), DEFAULT_CONFIG)
    const ran = await exec(
      [
        gitleaks,
        ...scanArgs(version, mirror),
        '--config',
        join(out, 'gitleaks.toml'),
        '--gitleaks-ignore-path',
        empty,
        '--no-banner',
        '--redact',
        '--log-level',
        'error',
        '--exit-code',
        '0',
        '--report-format',
        'json',
        '--report-path',
        report,
      ],
      { cwd: empty, timeoutMs: TIMEOUT_MS },
    )
    if (ran.timedOut) return { state: 'error', evidence: `gitleaks didn't finish within ${TIMEOUT_MS / 60_000} minutes; nothing was concluded` }
    const file = Bun.file(report)
    if (ran.code !== 0 || !(await file.exists())) {
      // the last line of its log, never the report
      const why = (ran.stderr || ran.stdout).trim().split('\n').at(-1)?.slice(0, 200) || `exited ${ran.code}`
      return { state: 'error', evidence: `gitleaks ${version} failed on ${root}: ${why}` }
    }
    // A repo serving several assets is scanned whole; an asset in a subfolder answers for its own files.
    const found = ((await file.json()) as Leak[]).filter(leak => leak.File.startsWith(prefix))
    const hashes = await Promise.all(found.map(leak => hashOnly(leak, root)))
    const spans = await Promise.all(found.map(leak => acrossLines(leak, root)))
    const ignoreFile = Bun.file(join(root, '.gitleaksignore'))
    const ignored = (await ignoreFile.exists()) ? ignoredIn(await ignoreFile.text()) : new Set<string>()
    const listedIgnored = found.filter((leak, i) => !hashes[i] && !spans[i] && isIgnored(leak, ignored))
    const leaks = found.filter((leak, i) => !hashes[i] && !spans[i] && !isIgnored(leak, ignored))
    const dismissed = hashes.filter(Boolean).length
    const hashAside = dismissed
      ? `; ${dismissed} matches of ${[...new Set(found.filter((_, i) => hashes[i]).map(leak => leak.RuleID))].join(', ')} on a bare 40-hex value (a commit hash, not a token) not counted`
      : ''
    // A listed finding stays in history: the repo says it was rotated, which only its owner can confirm.
    const ignoreAside = listedIgnored.length
      ? `; should confirm rotated: ${listedIgnored.length} findings the repo's .gitleaksignore lists (${listed([...new Set(listedIgnored.map(leak => describe(leak, prefix)))], 3)})`
      : ''
    const spanned = spans.filter(Boolean).length
    const spanAside = spanned ? `; ${spanned} generic-api-key matches of an empty setting that ran into the next line's name not counted` : ''
    const aside = `${hashAside}${spanAside}${ignoreAside}`
    const commits = await run(['git', 'rev-list', '--count', '--all'], root)
    const where = `${prefix ? `${prefix} in ` : ''}${commits.ok ? `${commits.stdout.trim()} commits` : 'the history'} of ${root}`
    if (leaks.length === 0) return { state: 'pass', evidence: `gitleaks ${version} found no secrets in ${where}${aside}` }
    const unique = [...new Set(leaks.map(leak => describe(leak, prefix)))]
    return { state: 'fail', evidence: `gitleaks ${version} found ${leaks.length} secrets in ${where}: ${listed(unique, SHOWN)}${aside}` }
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}
