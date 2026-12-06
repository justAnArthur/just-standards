import { expect, test } from 'bun:test'
import { GithubApi } from '../github/index.ts'
import { clashes, readSource, sourceRepo } from './sources.ts'

test('a pack source is read from what people paste', () => {
  expect(sourceRepo('justAnArthur/standards-justanarthur')).toEqual({ repo: 'justAnArthur/standards-justanarthur' })
  expect(sourceRepo('https://github.com/utegsk/standards-uteg.git')).toEqual({ repo: 'utegsk/standards-uteg' })
  expect(sourceRepo('github.com/utegsk/standards-uteg/tree/v2')).toEqual({ repo: 'utegsk/standards-uteg', ref: 'v2' })
  expect(sourceRepo('git@github.com:utegsk/standards-uteg.git')).toEqual({ repo: 'utegsk/standards-uteg' })
  expect(() => sourceRepo('https://gitlab.com/a/b')).toThrow()
  expect(() => sourceRepo('nope')).toThrow()
  expect(() => sourceRepo('owner/..')).toThrow()
})

/** GitHub as one repo's files at one commit. */
class FakeRepo extends GithubApi {
  calls: string[] = []
  constructor(private readonly content: Record<string, string>) {
    super('http://unused')
  }
  override repo = async (repo: string, token?: string) => {
    this.calls.push(`repo ${token ?? 'anonymous'}`)
    return { id: 9, full_name: repo, private: Boolean(token), default_branch: 'main' }
  }
  override commitSha = async (_repo: string, ref: string) => (ref === 'main' ? 'abc123' : 'def456')
  override files = async () => Object.keys(this.content).map(path => ({ path, sha: path }))
  override blob = async (_repo: string, sha: string) => this.content[sha]!
}

const item = (id: string) => `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: because\napplies_to: [website]\ncategory: legal\ncheck: { kind: http }\n`

test('a source’s packs and items are read as data, pinned to a commit', async () => {
  const api = new FakeRepo({
    'packs/rental/pack.yml': 'id: rental\nversion: 2\ntitle: Car and van rental\nitems: [prices, { id: deposit, since: 2 }]\n',
    'packs/rental/items/prices/item.yml': item('prices'),
    'packs/rental/items/deposit/item.yml': item('deposit'),
    'packs/rental/items/prices/check.ts': 'never read',
    'packs/rental/items/prices/recipe.md': '# Show prices\nWith VAT.',
    'README.md': '# x',
  })
  const source = await readSource(api, 'utegsk/standards-uteg', undefined, 'ghs_x')
  expect(source).toMatchObject({ repo: 'utegsk/standards-uteg', sha: 'abc123', private: true })
  expect(source.packs.map(pack => [pack.id, pack.title, pack.items.map(i => [i.key, i.since])])).toEqual([
    [
      'rental',
      'Car and van rental',
      [
        ['rental/prices', 1],
        ['rental/deposit', 2],
      ],
    ],
  ])
  expect((source.packs[0]!.items[0] as { recipe?: string }).recipe).toBe('# Show prices\nWith VAT.')
  expect((source.packs[0]!.items[1] as { recipe?: string }).recipe).toBeUndefined()
  expect((await readSource(api, 'utegsk/standards-uteg', 'v2')).sha).toBe('def456')
})

test('a source with a missing item or a broken file is refused, saying where', async () => {
  await expect(readSource(new FakeRepo({ 'packs/a/pack.yml': 'id: a\nversion: 1\ntitle: A\nitems: [x]\n' }), 'o/r', undefined)).rejects.toThrow(/lists x/)
  await expect(readSource(new FakeRepo({ 'packs/a/pack.yml': 'id: A!\nversion: 1\ntitle: A\nitems: []\n' }), 'o/r', undefined)).rejects.toThrow(
    /packs\/a\/pack.yml/,
  )
  await expect(readSource(new FakeRepo({ 'README.md': 'x' }), 'o/r', undefined)).rejects.toThrow(/no packs/)
})

test('a pack id the business already has is a clash', () => {
  expect(clashes({ packs: [{ id: 'rental' }, { id: 'uteg-web' }] }, [{ id: 'rental', from: 'the built-in packs' }])).toEqual([
    'rental is also in the built-in packs',
  ])
})
