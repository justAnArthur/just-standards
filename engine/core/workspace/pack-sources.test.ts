import { describe, expect, test } from 'bun:test'
import { lstat, mkdtemp, readlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importProblems } from '../catalog/index.ts'
import { ConfigError, loadWorkspace } from './load.ts'
import { ENGINE_ROOT, readSources, syncSources } from './pack-sources.ts'

const item = (id: string) => `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: because\napplies_to: [repo]\ncategory: docs\ncheck: { kind: script }\n`

/** A pack source in its own folder: one pack whose check imports only the SDK. */
async function source(packId = 'house', manifest = 'sdk: 1\n') {
  const dir = await mkdtemp(join(tmpdir(), 'standards-source-'))
  await Bun.write(join(dir, 'standards.yml'), manifest)
  await Bun.write(join(dir, `packs/${packId}/pack.yml`), `id: ${packId}\nversion: 1\ntitle: House\nitems: [rule]\n`)
  await Bun.write(join(dir, `packs/${packId}/items/rule/item.yml`), item('rule'))
  await Bun.write(
    join(dir, `packs/${packId}/items/rule/check.ts`),
    "import { type Context, type Outcome, SDK_VERSION } from 'just-standards/sdk'\nexport default async (_: Context): Promise<Outcome> => ({ state: 'pass', evidence: `sdk ${SDK_VERSION}` })\n",
  )
  return dir
}

async function workspace(sources: string) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-ws-'))
  await Bun.write(join(dir, 'packs.yml'), sources)
  return dir
}

describe('pack sources', () => {
  test('a path source loads next to the built-in packs, and its checks resolve the SDK to this engine', async () => {
    const src = await source()
    const ws = await loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))
    expect(ws.packs.get('house')?.source).toBe('house')
    expect(ws.packs.get('seo')?.source).toBe('built-in')
    expect(await readlink(join(src, 'node_modules/just-standards'))).toBe(ENGINE_ROOT)
    const check = await import(join(src, 'packs/house/items/rule/check.ts'))
    expect(await check.default({})).toEqual({ state: 'pass', evidence: 'sdk 1' })
  })

  test('a source may not reuse a built-in pack id', async () => {
    const src = await source('seo')
    expect(loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).rejects.toThrow('pack seo is in both built-in and house')
  })

  test('a source written for a newer SDK is refused with what to do', async () => {
    const src = await source('house', 'sdk: 99\n')
    expect(loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).rejects.toThrow('needs SDK 99')
  })

  test('a git source that was never synced says to sync it', async () => {
    const ws = await workspace('- { id: far, git: https://example.invalid/far.git }\n')
    expect(loadWorkspace(ws)).rejects.toThrow(ConfigError)
    expect(loadWorkspace(ws)).rejects.toThrow('run `standards packs sync`')
    expect(await lstat(join(ws, '.state/pack-sources/far')).catch(() => undefined)).toBeUndefined()
  })

  test('a git source is cloned by sync, at its ref, and then loads', async () => {
    const src = await source()
    const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: src })
    git('init', '-q', '-b', 'main')
    git('add', '.')
    git('commit', '-qm', 'one')
    git('tag', 'v1')
    const ws = await workspace(`- { id: house, git: ${src}, ref: v1 }\n`)
    const [synced] = await syncSources(ws, await readSources(ws))
    expect(synced?.dir).toBe(join(ws, '.state/pack-sources/house'))
    expect((await loadWorkspace(ws)).packs.get('house')?.source).toBe('house')
  })

  test('validate flags a pack that imports outside its own folder', async () => {
    const src = await source()
    await Bun.write(
      join(src, 'packs/house/items/rule/helper.ts'),
      "export { closeBrowser } from '../../../../../core/browser.ts'\nexport { x } from '../../lib.ts'\n",
    )
    const ws = await loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))
    const problems = (await importProblems(ws)).filter(p => p.startsWith('house:'))
    expect(problems).toEqual(['house: items/rule/helper.ts imports ../../../../../core/browser.ts, outside the pack: use just-standards/sdk'])
  })

  test('a source needs exactly one of path and git', async () => {
    expect(loadWorkspace(await workspace('- { id: both, path: /x, git: https://x }\n'))).rejects.toThrow('exactly one of path and git')
  })
})
