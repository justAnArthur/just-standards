import { describe, expect, test } from 'bun:test'
import { chmod, lstat, mkdtemp, readlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importProblems } from '../catalog/index.ts'
import { setEnv } from '../env/index.ts'
import { ConfigError, loadWorkspace } from './load.ts'
import { ENGINE_ROOT, readSources, syncSources } from './pack-sources.ts'

const TOKEN = `ghp_${'x'.repeat(36)}`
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

  test('a source may not take a built-in pack id in a folder of another name: packs are told apart by id', async () => {
    const src = await source('house')
    await Bun.write(join(src, 'packs/house/pack.yml'), 'id: seo\nversion: 1\ntitle: House\nitems: [rule]\n')
    await expect(loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).rejects.toThrow('id is seo, in a folder named house')
  })

  test("a workspace's own pack is named by its folder too", async () => {
    const ws = await workspace('')
    await Bun.write(join(ws, 'packs/mine/pack.yml'), 'id: seo\nversion: 1\ntitle: Mine\nitems: [rule]\n')
    await Bun.write(join(ws, 'packs/mine/items/rule/item.yml'), item('rule'))
    await expect(loadWorkspace(ws)).rejects.toThrow('id is seo, in a folder named mine')
  })

  test('a source may not be called built-in or workspace: its packs would pass for ours or the workspace’s own', async () => {
    const src = await source()
    for (const id of ['built-in', 'workspace'])
      await expect(loadWorkspace(await workspace(`- { id: ${id}, path: ${src} }\n`))).rejects.toThrow('give the source another id')
  })

  describe('aliases', () => {
    const aliased = (id: string, alias: string) => `${item(id)}aliases: [${alias}]\n`
    const pack = (id: string, items: string[]) => `id: ${id}\nversion: 1\ntitle: ${id}\nitems: [${items.join(', ')}]\n`

    test("the engine's own aliases hold when a workspace replaces seo, and when a source supplies a retired pack id", async () => {
      const ws = await workspace('')
      await Bun.write(join(ws, 'packs/seo/pack.yml'), pack('seo', ['rule']))
      await Bun.write(join(ws, 'packs/seo/items/rule/item.yml'), item('rule'))
      expect((await loadWorkspace(ws)).packs.get('seo')?.source).toBe('workspace')
      // website is a retired built-in pack id, whose old keys built-in items keep as aliases
      const src = await source('website')
      expect((await loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).packs.get('website')?.source).toBe('house')
    })

    test("a source's item may not have a key another origin's item keeps as an old key; the workspace's may", async () => {
      // sharing/og-image keeps website/og-image, the key it had in the retired built-in pack website
      const src = await source('website')
      await Bun.write(join(src, 'packs/website/pack.yml'), pack('website', ['og-image']))
      await Bun.write(join(src, 'packs/website/items/og-image/item.yml'), item('og-image'))
      await expect(loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).rejects.toThrow(
        'website/og-image is an old key of an item of built-in: give the item another id',
      )
      const ws = await workspace('')
      await Bun.write(join(ws, 'packs/website/pack.yml'), pack('website', ['og-image']))
      await Bun.write(join(ws, 'packs/website/items/og-image/item.yml'), item('og-image'))
      expect((await loadWorkspace(ws)).shadowed).toContain('sharing/og-image: alias website/og-image is the key of a loaded item, so it is ignored')
    })

    test('a source renames or retires its own pack: the old key leads to the item, and the old pack to it', async () => {
      const src = await source('neu')
      await Bun.write(join(src, 'packs/neu/items/rule/item.yml'), aliased('rule', 'old/rule'))
      const ws = await loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))
      expect([ws.aliases.get('old/rule'), ws.packAliases.get('old')]).toEqual(['neu/rule', ['neu/rule']])
    })

    test("a source's alias may not name a key of another origin: an unknown item of seo, a live key of seo, an old key a built-in item has", async () => {
      // scanners/dependency-vulns is the old key of a built-in item (security-source/vulns), in a pack no longer loaded
      for (const alias of ['seo/sneaked-in', 'seo/robots', 'scanners/dependency-vulns']) {
        const src = await source('house')
        await Bun.write(join(src, 'packs/house/items/rule/item.yml'), aliased('rule', alias))
        await expect(loadWorkspace(await workspace(`- { id: house, path: ${src} }\n`))).rejects.toThrow(
          `alias ${alias} belongs to built-in, not to the pack source house`,
        )
      }
    })

    test('between its own two packs it holds, also when the workspace replaces one of them', async () => {
      const src = await source('house')
      await Bun.write(join(src, 'packs/house/items/rule/item.yml'), aliased('rule', 'annex/old-rule'))
      await Bun.write(join(src, 'packs/annex/pack.yml'), pack('annex', []))
      const ws = await workspace(`- { id: house, path: ${src} }\n`)
      expect((await loadWorkspace(ws)).packAliases.get('annex')).toEqual(['house/rule'])
      await Bun.write(join(ws, 'packs/annex/pack.yml'), pack('annex', []))
      const replaced = await loadWorkspace(ws)
      expect([replaced.packs.get('annex')?.source, replaced.packAliases.get('annex')]).toEqual(['workspace', ['house/rule']])
    })

    test("its own old key the workspace's replacement still has is shadowed, not refused: a move and a rename", async () => {
      // a move between its own packs, with the workspace's copy of annex keeping old-rule
      const src = await source('house')
      await Bun.write(join(src, 'packs/house/items/rule/item.yml'), aliased('rule', 'annex/old-rule'))
      await Bun.write(join(src, 'packs/annex/pack.yml'), pack('annex', []))
      const ws = await workspace(`- { id: house, path: ${src} }\n`)
      await Bun.write(join(ws, 'packs/annex/pack.yml'), pack('annex', ['old-rule']))
      await Bun.write(join(ws, 'packs/annex/items/old-rule/item.yml'), item('old-rule'))
      expect((await loadWorkspace(ws)).shadowed).toEqual(['house/rule: alias annex/old-rule is the key of a loaded item, so it is ignored'])
      // a rename of old to neu, with the workspace keeping a copy of old
      const renamed = await source('neu')
      await Bun.write(join(renamed, 'packs/neu/items/rule/item.yml'), aliased('rule', 'old/rule'))
      const kept = await workspace(`- { id: house, path: ${renamed} }\n`)
      await Bun.write(join(kept, 'packs/old/pack.yml'), pack('old', ['rule']))
      await Bun.write(join(kept, 'packs/old/items/rule/item.yml'), item('rule'))
      expect((await loadWorkspace(kept)).shadowed).toEqual(['neu/rule: alias old/rule is the key of a loaded item, so it is ignored'])
    })

    test("a workspace item's alias doesn't take a source's own old key from it: two renames, and the workspace's own alias", async () => {
      const both = (id: string, keys: string[]) => `${item(id)}aliases: [${keys.join(', ')}]\n`
      // a source renamed a to b to c; the workspace keeps a/rule and b/rule, b/rule aliasing a/rule
      const renamed = await source('c')
      await Bun.write(join(renamed, 'packs/c/items/rule/item.yml'), both('rule', ['a/rule', 'b/rule']))
      const kept = await workspace(`- { id: house, path: ${renamed} }\n`)
      await Bun.write(join(kept, 'packs/a/pack.yml'), pack('a', ['rule']))
      await Bun.write(join(kept, 'packs/a/items/rule/item.yml'), item('rule'))
      await Bun.write(join(kept, 'packs/b/pack.yml'), pack('b', ['rule']))
      await Bun.write(join(kept, 'packs/b/items/rule/item.yml'), aliased('rule', 'a/rule'))
      expect((await loadWorkspace(kept)).shadowed).toHaveLength(3)
      // a source's neu/rule aliases old/rule; the workspace keeps old/rule and its own mine/rule aliases it too
      const src = await source('neu')
      await Bun.write(join(src, 'packs/neu/items/rule/item.yml'), aliased('rule', 'old/rule'))
      const ws = await workspace(`- { id: house, path: ${src} }\n`)
      await Bun.write(join(ws, 'packs/old/pack.yml'), pack('old', ['rule']))
      await Bun.write(join(ws, 'packs/old/items/rule/item.yml'), item('rule'))
      await Bun.write(join(ws, 'packs/mine/pack.yml'), pack('mine', ['rule']))
      await Bun.write(join(ws, 'packs/mine/items/rule/item.yml'), aliased('rule', 'old/rule'))
      expect((await loadWorkspace(ws)).shadowed).toHaveLength(2)
    })

    test('a workspace item and a source item aliasing one retired key nobody has is two items under one key: refused', async () => {
      const src = await source('neu')
      await Bun.write(join(src, 'packs/neu/items/rule/item.yml'), aliased('rule', 'gone/rule'))
      const ws = await workspace(`- { id: house, path: ${src} }\n`)
      await Bun.write(join(ws, 'packs/mine/pack.yml'), pack('mine', ['rule']))
      await Bun.write(join(ws, 'packs/mine/items/rule/item.yml'), aliased('rule', 'gone/rule'))
      await expect(loadWorkspace(ws)).rejects.toThrow(/alias gone\/rule is also an alias of (neu|mine)\/rule/)
    })

    test("an old key of the engine's stays the engine's when the workspace replaces its pack without it", async () => {
      // security-source/vulns lists scanners/dependency-vulns; the workspace's security-source has no such item
      const src = await source('house')
      await Bun.write(join(src, 'packs/house/items/rule/item.yml'), aliased('rule', 'scanners/dependency-vulns'))
      const ws = await workspace(`- { id: house, path: ${src} }\n`)
      await Bun.write(join(ws, 'packs/security-source/pack.yml'), pack('security-source', ['rule']))
      await Bun.write(join(ws, 'packs/security-source/items/rule/item.yml'), item('rule'))
      await expect(loadWorkspace(ws)).rejects.toThrow('alias scanners/dependency-vulns belongs to built-in, not to the pack source house')
    })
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

  test('a ref that reads as an option is a ref: it names no commit', async () => {
    const src = await source()
    const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: src })
    git('init', '-q', '-b', 'main')
    git('add', '.')
    git('commit', '-qm', 'one')
    const ws = await workspace(`- { id: house, git: ${src}, ref: "--force" }\n`)
    await expect(syncSources(ws, await readSources(ws))).rejects.toThrow('rev-parse')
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

describe('the git that syncs sources', () => {
  async function setup() {
    const ws = await workspace('- { id: house, git: "git@github.com:acme/house.git" }\n')
    const saw = join(ws, 'saw')
    await Bun.write(join(ws, 'ssh.sh'), `#!/bin/sh\necho "$* \${GH_TOKEN:-without a token}" >> ${saw}\nexit 1\n`)
    await chmod(join(ws, 'ssh.sh'), 0o755)
    const restore = setEnv({ GH_TOKEN: TOKEN, GIT_SSH_COMMAND: join(ws, 'ssh.sh'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
    return { ws, restore, seen: async () => ((await Bun.file(saw).exists()) ? Bun.file(saw).text() : '') }
  }

  test("clones a GitHub source with the token, whatever the workspace's own repo is set to", async () => {
    const { ws, restore, seen } = await setup()
    try {
      for (const args of [
        ['init', '-q'],
        ['config', 'core.pager', 'less'],
        ['config', 'url.git@git.example:.insteadOf', 'git@github.com:'],
      ])
        Bun.spawnSync(['git', ...args], { cwd: ws })
      await expect(syncSources(ws, await readSources(ws))).rejects.toThrow(ConfigError)
      expect(await seen()).toContain('git@github.com')
      expect(await seen()).toContain(TOKEN)
    } finally {
      restore()
    }
  })

  test("runs none in a source's clone that has a setting it may not have", async () => {
    const { ws, restore, seen } = await setup()
    try {
      const dir = join(ws, '.state/pack-sources/house')
      Bun.spawnSync(['git', 'init', '-q', dir])
      Bun.spawnSync(['git', 'config', 'core.pager', 'less'], { cwd: dir })
      await expect(syncSources(ws, await readSources(ws))).rejects.toThrow('core.pager')
      expect(await seen()).toBe('')
    } finally {
      restore()
    }
  })
})
