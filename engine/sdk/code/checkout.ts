import { join } from 'node:path'
import { type Context, remoteFile, remoteFiles } from '../../core/checks/index.ts'
import { run } from '../../core/shell/index.ts'
import { type CouldntMeasureReason, expandHome, type Outcome } from '../../core/workspace/index.ts'

/** The asset's tracked files: its local checkout, else its default branch on GitHub. */
export interface Checkout {
  where: string
  local: boolean
  files: string[]
  read: (path: string) => Promise<string | undefined>
  /** A file's bytes, from a local checkout only. */
  bytes?: (path: string) => Promise<Uint8Array | undefined>
}

const MAX_BYTES = 1_000_000

export async function checkout({ asset }: Context): Promise<Checkout | Outcome> {
  if (asset.path) {
    const root = expandHome(asset.path)
    const listed = await run(['git', 'ls-files'], root)
    if (!listed.ok) return { state: 'error', reason: 'prerequisite', evidence: `${root} is not a git checkout` }
    return {
      where: root,
      local: true,
      files: listed.stdout.split('\n').filter(Boolean),
      read: async path => {
        const file = Bun.file(join(root, path))
        return (await file.exists()) && file.size <= MAX_BYTES ? file.text() : undefined
      },
      bytes: async path => {
        const file = Bun.file(join(root, path))
        return (await file.exists()) && file.size <= MAX_BYTES * 10 ? file.bytes() : undefined
      },
    }
  }
  if (!asset.repo) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has neither a path nor a repo` }
  const repo = asset.repo
  let files: string[]
  try {
    files = await remoteFiles(repo)
  } catch (error) {
    return { state: 'error', reason: 'error', evidence: error instanceof Error ? error.message : String(error) }
  }
  return { where: `github.com/${repo}`, local: false, files, read: path => remoteFile(repo, path) }
}

export const isOutcome = (value: Checkout | Outcome): value is Outcome => 'state' in value

/** What a check found in the repo: a failure, a pass, that it doesn't apply, or why it couldn't tell. Each says what was seen. */
export type Verdict = { fail: string } | { pass: string } | { na: string } | { error: string; reason?: CouldntMeasureReason }

/** Runs `judge` on the asset's checkout and turns its verdict into the outcome. */
export async function inRepo(ctx: Context, judge: (co: Checkout) => Promise<Verdict>): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const verdict = await judge(co)
  if ('fail' in verdict) return { state: 'fail', evidence: verdict.fail }
  if ('na' in verdict) return { state: 'na', evidence: verdict.na }
  if ('error' in verdict) return { state: 'error', evidence: verdict.error, ...(verdict.reason && { reason: verdict.reason }) }
  return { state: 'pass', evidence: verdict.pass }
}

/**
 * Files with one of `names` in the folders above a local checkout's folder, up to its repo's root, nearest first, as
 * paths from the checkout (`../../pnpm-lock.yaml`) that its `read` takes: a monorepo app's lockfile and `.npmrc` sit at
 * the workspace root, outside the app's folder. None for a remote checkout, or one at its repo's root.
 */
export async function above(co: Checkout, names: readonly string[]): Promise<string[]> {
  if (!co.local) return []
  const prefix = await run(['git', 'rev-parse', '--show-prefix'], co.where)
  const depth = prefix.ok ? prefix.stdout.trim().split('/').filter(Boolean).length : 0
  const found: string[] = []
  for (let up = 1; up <= depth; up++)
    for (const name of names) {
      const path = `${'../'.repeat(up)}${name}`
      if (await Bun.file(join(co.where, path)).exists()) found.push(path)
    }
  return found
}

/**
 * The files above a local checkout's folder (from `above`) that git tracks, nearest first: an ignored or untracked file
 * above a monorepo app isn't the repo's.
 */
export async function trackedAbove(co: Checkout, names: readonly string[]): Promise<string[]> {
  const kept: string[] = []
  for (const path of await above(co, names)) if ((await run(['git', 'ls-files', '--error-unmatch', '--', path], co.where)).ok) kept.push(path)
  return kept
}
