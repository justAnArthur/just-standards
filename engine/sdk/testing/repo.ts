import { test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '../../core/checks/index.ts'
import type { Asset, Business, LoadedItem } from '../../core/workspace/index.ts'

import { env } from '../../core/env/index.ts'

export { setEnv } from '../../core/env/index.ts'
/** Serves one origin from another, a local server: `alias('https://npm.pkg.github.com', local)`; the returned function undoes it. */
export { alias } from '../../core/checks/index.ts'

/**
 * `test` for a test that runs `tools` (eslint, tsc, gitleaks): where one is missing it is skipped locally, with bun's
 * notice, and fails on CI (CI set), so a CI without the tools never passes on skipped tests.
 */
export function withTools(...tools: string[]): (name: string, fn: () => Promise<void> | void, timeout?: number) => void {
  const missing = tools.filter(tool => !Bun.which(tool, { PATH: env().PATH }))
  if (missing.length === 0) return (name, fn, timeout) => test(name, fn, timeout)
  if (env().CI)
    return (name, _fn, timeout) =>
      test(
        name,
        () => {
          throw new Error(`${missing.join(', ')} not installed on CI: this test can't run`)
        },
        timeout,
      )
  return (name, fn, timeout) => test.skip(name, fn, timeout)
}

/** A git repo in a temp dir with these files tracked. */
export async function gitRepo(files: Record<string, string | Uint8Array>) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-pack-'))
  for (const [path, text] of Object.entries(files)) await Bun.write(join(dir, path), text)
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ])
    Bun.spawnSync(['git', ...args], { cwd: dir })
  return dir
}

const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as unknown as Business

export const contextOf = (asset: Partial<Asset>): Context => ({
  business,
  asset: { id: 'repo', kind: 'repo', ...asset } as Asset,
  item: {} as LoadedItem,
})
