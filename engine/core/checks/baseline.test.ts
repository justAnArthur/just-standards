import { beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCell, selectCells } from './cells.ts'
import { BASELINE, defaultBranchBaseline, writeBaseline } from './baseline.ts'
import { Item, loadWorkspace, type Workspace } from '../workspace/index.ts'

// Ratchet items that count a word's lines in src/, one finding per line: TODO under the rule `todo`, FIXME with no rule.
const counting = (word: string, rule: string | undefined) => `import type { Context, Finding, Outcome } from 'just-standards/sdk'
export default async ({ asset }: Context): Promise<Outcome> => {
  const findings: Finding[] = []
  for (const file of ['src/a.ts', 'src/b.ts']) {
    const handle = Bun.file(\`\${asset.path}/\${file}\`)
    if (!(await handle.exists())) continue
    ;(await handle.text()).split('\\n').forEach((text, i) => { if (text.includes('${word}')) findings.push({ file, ${rule ? `rule: '${rule}', ` : ''}line: i + 1 }) })
  }
  return findings.length ? { state: 'fail', evidence: \`\${findings.length} ${word}s\`, findings } : { state: 'pass', evidence: 'no ${word}' }
}
`

const sh = (cwd: string, ...args: string[]) => {
  const out = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  if (out.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${out.stderr.toString()}`)
}

let ws: Workspace
let repo = ''

async function setup() {
  const tmp = await mkdtemp(join(tmpdir(), 'standards-ratchet-'))
  const origin = join(tmp, 'origin.git')
  repo = join(tmp, 'repo')
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
  sh(tmp, 'clone', '-q', origin, repo)
  await Bun.write(join(repo, 'src/a.ts'), 'const a = 1 // TODO one\nconst b = 2 // TODO two\n')
  sh(repo, 'add', '-A')
  sh(repo, 'commit', '-qm', 'start')
  sh(repo, 'push', '-q', 'origin', 'HEAD:main')
  sh(repo, 'remote', 'set-head', 'origin', '--auto')

  const src = join(tmp, 'source')
  await Bun.write(join(src, 'standards.yml'), 'sdk: 1\n')
  await Bun.write(join(src, 'packs/house/pack.yml'), 'id: house\nversion: 1\ntitle: House\nitems: [todos, fixmes, broken]\n')
  const item = async (id: string, check: string) => {
    await Bun.write(
      join(src, `packs/house/items/${id}/item.yml`),
      `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: because\napplies_to: [repo]\ncategory: code\nratchet: true\ncheck: { kind: script }\n`,
    )
    await Bun.write(join(src, `packs/house/items/${id}/check.ts`), check)
  }
  await item('todos', counting('TODO', 'todo'))
  await item('fixmes', counting('FIXME', undefined))
  await item('broken', "export default async () => ({ state: 'fail', evidence: 'the build failed' })\n")
  const dir = join(tmp, 'ws')
  await Bun.write(join(dir, 'packs.yml'), `- { id: house, path: ${src} }\n`)
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    `id: acme\nname: Acme\nassets:\n  - { id: code, kind: repo, repo: acme/app, path: ${repo} }\n  - { id: app, kind: repo, repo: acme/app, path: ${repo}/app }\npacks: [house]\n`,
  )
  ws = await loadWorkspace(dir)
}

const check = async (item = 'house/todos', asset = 'code') => {
  const business = ws.businesses[0]!
  const [cell] = selectCells(business, ws, { items: [item], asset })
  return checkCell(business, cell!, ws.dir)
}

const findings = (...lines: number[]) => lines.map(line => ({ file: 'src/a.ts', rule: 'todo', line }))

describe('ratchet', () => {
  beforeAll(setup)

  test('without a baseline, every finding is new', async () => {
    const result = await check()
    expect(result.state).toBe('fail')
    expect(result.evidence).toContain('2 new past the baseline: src/a.ts (todo):1,2 2 (baseline 0)')
  })

  test('findings the baseline records pass, and the evidence says how many are left', async () => {
    await writeBaseline(repo, 'house/todos', findings(1, 2))
    sh(repo, 'add', '-A')
    sh(repo, 'commit', '-qm', 'baseline')
    sh(repo, 'push', '-q', 'origin', 'HEAD:main')
    const result = await check()
    expect(result.state).toBe('pass')
    expect(result.evidence).toContain(`no finding past ${BASELINE}; 2 known there to fix`)
  })

  test('a new finding in a file the baseline knows fails, naming its lines', async () => {
    await Bun.write(join(repo, 'src/a.ts'), 'const a = 1 // TODO one\nconst b = 2 // TODO two\nconst c = 3 // TODO three\n')
    const result = await check()
    expect(result.state).toBe('fail')
    expect(result.evidence).toContain('1 new past the baseline: src/a.ts (todo):1,2,3 3 (baseline 2)')
  })

  test('junk: a baseline looser than the code fails until it is tightened', async () => {
    await Bun.write(join(repo, 'src/a.ts'), 'const a = 1 // TODO one\nconst b = 2\n')
    const loose = await check()
    expect(loose.state).toBe('fail')
    expect(loose.evidence).toContain('tighten it with `standards baseline` (src/a.ts (todo) 2 → 1)')
    await writeBaseline(repo, 'house/todos', findings(1))
    expect((await check()).state).toBe('pass')
  })

  test('junk: a baseline grown past the default branch fails, though it covers the code', async () => {
    await Bun.write(join(repo, 'src/b.ts'), '// TODO new file\n')
    await writeBaseline(repo, 'house/todos', [...findings(1), { file: 'src/b.ts', rule: 'todo', line: 1 }])
    const result = await check()
    expect(result.state).toBe('fail')
    expect(result.evidence).toContain('grew against the default branch')
    expect(result.evidence).toContain('src/b.ts (todo) 0 → 1')
  })

  test('a checkout with no default branch to hold the baseline to is an error, not a pass', async () => {
    sh(repo, 'remote', 'set-head', 'origin', '--delete')
    const result = await check()
    expect(result.state).toBe('error')
    expect(result.evidence).toContain('has no default branch')
    sh(repo, 'remote', 'set-head', 'origin', '--auto')
  })

  test('a baseline that is not one is an error', async () => {
    await Bun.write(join(repo, BASELINE), '{"version":2}')
    const result = await check()
    expect(result.state).toBe('error')
    expect(result.evidence).toContain('is not a baseline')
  })
  test('an item adopted later starts its own baseline, though the default branch has one for another item', async () => {
    // the last test left junk in the baseline: back to the committed one
    sh(repo, 'checkout', '-q', '--', BASELINE)
    await Bun.write(join(repo, 'src/a.ts'), 'const a = 1 // TODO one\nconst b = 2 // TODO two // FIXME\n')
    await writeBaseline(repo, 'house/fixmes', [{ file: './src/a.ts', line: 2 }])
    const result = await check('house/fixmes')
    expect(result.state).toBe('pass')
    expect(result.evidence).toContain('1 known there to fix')
    // the rule-less finding is counted under `*`, and `./` is the same file
    expect(JSON.parse(await Bun.file(join(repo, BASELINE)).text()).items['house/fixmes']).toEqual({ 'src/a.ts': { '*': 1 } })
  })

  test('junk: deleting the baseline turns every known finding into a new one', async () => {
    await Bun.write(join(repo, BASELINE), '{"version":1,"items":{}}')
    const result = await check()
    expect(result.state).toBe('fail')
    // src/a.ts's 2 and src/b.ts's 1, all known before
    expect(result.evidence).toContain('3 new past the baseline')
    sh(repo, 'checkout', '-q', '--', BASELINE)
  })

  test('a fail that names no findings stays a fail', async () => {
    const result = await check('house/broken')
    expect(result.state).toBe('fail')
    expect(result.evidence).toBe('the build failed')
  })

  test('an app in a subfolder keeps its baseline there and is held to the default branch at that path', async () => {
    await Bun.write(join(repo, 'app/src/a.ts'), '// TODO app\n')
    await writeBaseline(join(repo, 'app'), 'house/todos', [{ file: 'src/a.ts', rule: 'todo', line: 1 }])
    sh(repo, 'add', '-A')
    sh(repo, 'commit', '-qm', 'app baseline')
    sh(repo, 'push', '-q', 'origin', 'HEAD:main')
    expect((await check('house/todos', 'app')).state).toBe('pass')
    await writeBaseline(join(repo, 'app'), 'house/todos', [
      { file: 'src/a.ts', rule: 'todo', line: 1 },
      { file: 'src/a.ts', rule: 'todo', line: 2 },
    ])
    await Bun.write(join(repo, 'app/src/a.ts'), '// TODO app\n// TODO again\n')
    const grown = await check('house/todos', 'app')
    expect(grown.state).toBe('fail')
    expect(grown.evidence).toContain('src/a.ts (todo) 1 → 2')
  })

  test('junk: a default branch that is not fetched is an error, not "no baseline yet"', async () => {
    sh(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone')
    const result = await check()
    expect(result.state).toBe('error')
    expect(result.evidence).toContain("origin/gone, the default branch, isn't fetched")
    sh(repo, 'remote', 'set-head', 'origin', '--auto')
  })

  test('only a script check can be a ratchet', () => {
    const parsed = Item.safeParse({
      id: 'x',
      version: 1,
      title: 'x',
      why: 'y',
      applies_to: ['repo'],
      category: 'code',
      ratchet: true,
      check: { kind: 'repo', expect: [{ glob: '**/.env', max: 0 }] },
    })
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toContain('a ratchet item needs a script check')
  })
})

test('a baseline on the default branch that git cannot read is an error, not a missing one', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'standards-ratchet-'))
  const [origin, checkout] = [join(tmp, 'origin.git'), join(tmp, 'repo')]
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
  sh(tmp, 'clone', '-q', origin, checkout)
  await writeBaseline(checkout, 'house/todos', findings(1))
  sh(checkout, 'add', '-A')
  sh(checkout, 'commit', '-qm', 'baseline')
  sh(checkout, 'push', '-q', 'origin', 'HEAD:main')
  sh(checkout, 'remote', 'set-head', 'origin', '--auto')
  expect((await defaultBranchBaseline(checkout))?.items['house/todos']).toBeDefined()
  const object = (name: string) => Bun.spawnSync(['git', 'rev-parse', name], { cwd: checkout }).stdout.toString().trim()
  for (const missing of [object(`HEAD:${BASELINE}`), object('HEAD:.standards')]) {
    const loose = join(checkout, '.git/objects', missing.slice(0, 2), missing.slice(2))
    const kept = await Bun.file(loose).bytes()
    await rm(loose, { force: true })
    await expect(defaultBranchBaseline(checkout)).rejects.toThrow("can't read origin/main:.standards/baseline.json")
    await Bun.write(loose, kept)
  }
})
