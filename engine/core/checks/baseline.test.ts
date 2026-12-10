import { beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCell, selectCells } from './cells.ts'
import { BASELINE, writeBaseline } from './baseline.ts'
import { loadWorkspace, type Workspace } from '../workspace/index.ts'

// A ratchet item that counts TODO lines in src/, one finding per line, under the rule `todo`.
const CHECK = `import type { Context, Finding, Outcome } from 'just-standards/sdk'
export default async ({ asset }: Context): Promise<Outcome> => {
  const findings: Finding[] = []
  for (const file of ['src/a.ts', 'src/b.ts']) {
    const handle = Bun.file(\`\${asset.path}/\${file}\`)
    if (!(await handle.exists())) continue
    ;(await handle.text()).split('\\n').forEach((text, i) => { if (text.includes('TODO')) findings.push({ file, rule: 'todo', line: i + 1 }) })
  }
  return findings.length ? { state: 'fail', evidence: \`\${findings.length} TODOs\`, findings } : { state: 'pass', evidence: 'no TODO' }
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
  await Bun.write(join(src, 'packs/house/pack.yml'), 'id: house\nversion: 1\ntitle: House\nitems: [todos]\n')
  await Bun.write(
    join(src, 'packs/house/items/todos/item.yml'),
    'id: todos\nversion: 1\ntitle: No TODOs\nwhy: because\napplies_to: [repo]\ncategory: code\nratchet: true\ncheck: { kind: script }\n',
  )
  await Bun.write(join(src, 'packs/house/items/todos/check.ts'), CHECK)
  const dir = join(tmp, 'ws')
  await Bun.write(join(dir, 'packs.yml'), `- { id: house, path: ${src} }\n`)
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    `id: acme\nname: Acme\nassets:\n  - { id: code, kind: repo, repo: acme/app, path: ${repo} }\npacks: [house]\n`,
  )
  ws = await loadWorkspace(dir)
}

const check = async () => {
  const business = ws.businesses[0]!
  const [cell] = selectCells(business, ws, { items: ['house/todos'] })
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
})
