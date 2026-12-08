// The repo's own source files, as the pack's checks count them: tracked JavaScript and TypeScript, without what a
// tool generates or a test fixture holds.

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { env, hostEnv } from 'just-standards/sdk'

export const SOURCE = /\.[cm]?[jt]sx?$/
export const TS = /\.[cm]?tsx?$/
/** Build output, vendored and generated code, and fixtures: not the repo's own code. */
export const GENERATED =
  /(^|\/)(node_modules|dist|build|out|\.next|\.turbo|\.vercel|\.output|\.svelte-kit|coverage|vendor|generated|__generated__|storybook-static|fixtures?|__fixtures__|\.worktrees)\/|\.d\.[cm]?ts$|\.min\.[cm]?js$|(^|\/)(payload-types\.ts|importMap\.js|next-env\.d\.ts)$/

export const isOwnSource = (path: string) => SOURCE.test(path) && !GENERATED.test(path)

/** The tracked files in `dir`, relative to it. */
export async function trackedIn(dir: string) {
  const listed = Bun.spawnSync(['git', 'ls-files'], { cwd: dir, env: hostEnv() })
  return listed.stdout.toString().split('\n').filter(Boolean)
}

/** Folders by how many of the paths they hold, the most first: `src/lib/ (40), app/ (3)`. */
export function byFolder(paths: string[], depth = 2, max = 4) {
  const counts = new Map<string, number>()
  for (const path of paths) {
    const parts = path.split('/').slice(0, -1).slice(0, depth)
    const folder = parts.length ? `${parts.join('/')}/` : './'
    counts.set(folder, (counts.get(folder) ?? 0) + 1)
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1])
  return (
    sorted
      .slice(0, max)
      .map(([folder, n]) => `${folder} (${n})`)
      .join(', ') + (sorted.length > max ? `, and ${sorted.length - max} more folders` : '')
  )
}

/** A program from the checkout's node_modules/.bin, from `from` up to `top` (hoisted in a workspace), else from PATH. */
export function binary(name: string, from: string, top: string) {
  for (let at = from; ; at = dirname(at)) {
    const bin = join(at, 'node_modules', '.bin', name)
    if (existsSync(bin)) return bin
    if (at === top || at === dirname(at)) break
  }
  return Bun.which(name, { PATH: env().PATH }) ?? undefined
}

/** A rule's severity from a config: 2 (error), 1 (warn) or 0 (off), from `"error"`, `2`, `["error", {…}]`. */
export function level(entry: unknown): 0 | 1 | 2 {
  const value = Array.isArray(entry) ? entry[0] : entry
  if (value === 2 || value === 'error') return 2
  if (value === 1 || value === 'warn') return 1
  return 0
}
