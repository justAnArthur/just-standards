// Migration 0012 on data shaped like production's: two accounts as businesses, their repos with websites under them,
// a website of no repo, runs over several repos, waivers on one asset and on all of them, fix runs.
import { beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { connect, type Db, migrate } from './index.ts'

const folder = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle')
const MIGRATION = '0012_business_per_project'

/** The committed migrations up to (not including) `tag`, in a folder of their own. */
function migrationsBefore(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'))
  cpSync(folder, dir, { recursive: true })
  const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.slice(
    0,
    journal.entries.findIndex(entry => entry.tag === tag),
  )
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal))
  return dir
}

const rows = async <T>(db: Db, query: ReturnType<typeof sql>) => (await db.execute(query)) as unknown as { rows: T[] }
const all = async <T>(db: Db, text: string) => (await rows<T>(db, sql.raw(text))).rows

/** Production's shape, before: `business` per account; websites under their repo by `parent_id`. */
async function seed(db: Db) {
  const statements = `
    INSERT INTO "user" (id, name, email) VALUES ('arthur', 'Arthur', 'a@example.com'), ('teammate', 'Teammate', 't@example.com');
    INSERT INTO github_installation (id, account_id, account_login, account_type) VALUES (7, 70, 'utegsk', 'Organization'), (8, 80, 'justAnArthur', 'User'), (9, 90, 'gone', 'Organization');
    INSERT INTO installation_repo (id, installation_id, full_name, private) VALUES
      (1, 7, 'utegsk/camasys', true), (2, 7, 'utegsk/uteg-www', false), (3, 7, 'utegsk/infinity-forwarding-www', false), (4, 7, 'utegsk/uteg-api', true),
      (5, 8, 'justAnArthur/just-agents', false), (6, 8, 'justAnArthur/justanarthur', false);
    INSERT INTO business (id, slug, name, installation_id, context_md, nightly) VALUES
      ('acc-uteg', 'utegsk', 'UTEG', 7, 'We build web sites for Slovak firms.', false),
      ('acc-arthur', 'justanarthur', 'justAnArthur', 8, '', true),
      ('acc-gone', 'gone', 'gone', 9, '', true);
    INSERT INTO membership (business_id, user_id, role, source, default_worker, can_approve) VALUES
      ('acc-uteg', 'arthur', 'owner', 'github', 'm1:w1', '{}'), ('acc-uteg', 'teammate', 'member', 'invite', null, '{seo/*}'), ('acc-arthur', 'arthur', 'owner', 'github', null, '{}');
    INSERT INTO invite (id, business_id, github_id, github_login, role) VALUES ('inv-1', 'acc-uteg', 123, 'someone', 'member');
    INSERT INTO adoption (business_id, pack) VALUES ('acc-uteg', 'brand'), ('acc-uteg', 'seo');
    INSERT INTO pack_source (id, business_id, repo, sha, private, packs, read_at) VALUES ('src-1', 'acc-uteg', 'utegsk/standards', 'abc', true, '[]', now());
    INSERT INTO asset (id, business_id, slug, kind, name, repo_id, repo, url, parent_id) VALUES
      ('a-camasys', 'acc-uteg', 'camasys', 'repo', 'camasys', 1, 'utegsk/camasys', null, null),
      ('a-uteg-www', 'acc-uteg', 'uteg-www', 'repo', 'uteg-www', 2, 'utegsk/uteg-www', 'https://www.uteg.sk', null),
      ('a-infinity', 'acc-uteg', 'infinity-forwarding-www', 'repo', 'infinity-forwarding-www', 3, 'utegsk/infinity-forwarding-www', null, null),
      ('a-api', 'acc-uteg', 'uteg-api', 'repo', 'uteg-api', 4, 'utegsk/uteg-api', null, null),
      ('s-camasys', 'acc-uteg', 'camasys-site', 'website', 'www.camasys.com', null, null, 'https://www.camasys.com', 'a-camasys'),
      ('s-uteg', 'acc-uteg', 'uteg-sk-site', 'website', 'www.uteg.sk', null, null, 'https://www.uteg.sk', 'a-uteg-www'),
      ('s-infinity', 'acc-uteg', 'infinityforwarding-eu-site', 'website', 'www.infinityforwarding.eu', null, null, 'https://www.infinityforwarding.eu', 'a-infinity'),
      ('s-old', 'acc-uteg', 'old-uteg-sk-site', 'website', 'old.uteg.sk', null, null, 'https://old.uteg.sk', null),
      ('a-agents', 'acc-arthur', 'just-agents', 'repo', 'just-agents', 5, 'justAnArthur/just-agents', null, null),
      ('a-profile', 'acc-arthur', 'justanarthur', 'repo', 'justanarthur', 6, 'justAnArthur/justanarthur', null, null);
    INSERT INTO asset_standard (asset_id, key, "on") VALUES ('s-camasys', 'seo/canonical', false);
    INSERT INTO waiver (id, business_id, asset_id, item, reason) VALUES
      ('w-one', 'acc-uteg', 's-camasys', 'brand/favicon', 'The favicon comes with the redesign'),
      ('w-all', 'acc-uteg', null, 'seo/sitemap', 'No sitemaps until the CMS move'),
      ('w-gone', 'acc-gone', null, 'seo/sitemap', 'nothing to waive');
    INSERT INTO check_run (id, business_id, executor, state, items, assets, trigger, created_at) VALUES
      ('run-full', 'acc-uteg', 'sandbox', 'done', '{}', '{}', 'manual', now() - interval '3 days'),
      ('run-cell', 'acc-uteg', 'sandbox', 'done', '{brand/favicon}', '{camasys-site}', 'recheck', now() - interval '2 days'),
      ('run-nightly', 'acc-uteg', 'sandbox', 'done', '{}', '{uteg-www,uteg-sk-site,uteg-api}', 'nightly', now() - interval '1 day'),
      ('run-failed', 'acc-uteg', 'sandbox', 'failed', '{}', '{}', 'manual', now() - interval '1 hour'),
      ('run-arthur', 'acc-arthur', 'fake', 'done', '{}', '{}', 'manual', now()),
      ('run-gone', 'acc-gone', 'fake', 'done', '{}', '{}', 'manual', now());
    INSERT INTO result (check_run_id, asset_id, item, item_version, state, evidence, checked_at, ms) VALUES
      ('run-full', 'a-camasys', 'code/readme', 1, 'pass', 'ok', now() - interval '3 days', 5),
      ('run-full', 's-camasys', 'brand/favicon', 1, 'fail', 'none', now() - interval '3 days', 5),
      ('run-full', 's-camasys', 'seo/title', 1, 'pass', 'ok', now() - interval '3 days', 5),
      ('run-full', 's-uteg', 'seo/title', 1, 'fail', 'none', now() - interval '3 days', 5),
      ('run-full', 's-old', 'seo/title', 1, 'pass', 'ok', now() - interval '3 days', 5),
      ('run-cell', 's-camasys', 'brand/favicon', 1, 'pass', 'ok', now() - interval '2 days', 5),
      ('run-nightly', 's-uteg', 'seo/title', 1, 'pass', 'ok', now() - interval '1 day', 5),
      ('run-arthur', 'a-agents', 'code/readme', 1, 'pass', 'ok', now(), 5);
    INSERT INTO cell (asset_id, item, state, result_id, checked_at)
      SELECT DISTINCT ON (asset_id, item) asset_id, item, state, id, checked_at FROM result ORDER BY asset_id, item, checked_at DESC;
    INSERT INTO fix_run (id, business_id, asset_id, items, worker_id, preset, state) VALUES ('fix-1', 'acc-uteg', 's-camasys', '{brand/favicon}', 'w1', '{}', 'done');
  `
  for (const statement of statements.split(/;\s*\n/).filter(text => text.trim())) await db.execute(sql.raw(statement))
}

describe('0012: a business per project', () => {
  let db: Db
  let dir: string
  let before: { results: number; cells: number }

  beforeAll(async () => {
    db = await connect('pglite://memory')
    dir = migrationsBefore(MIGRATION)
    await migrate(db, 'pglite://memory', dir)
    rmSync(dir, { recursive: true })
    await seed(db)
    before = {
      results: (await all<{ n: number }>(db, 'select count(*)::int n from result'))[0]!.n,
      cells: (await all<{ n: number }>(db, 'select count(*)::int n from cell'))[0]!.n,
    }
    await migrate(db, 'pglite://memory')
  })

  test('the old business is the account, with its members, invites, packs and sources', async () => {
    expect(await all(db, 'select id, slug, name, installation_id from github_account order by slug')).toEqual([
      { id: 'acc-gone', slug: 'gone', name: 'gone', installation_id: 9 },
      { id: 'acc-arthur', slug: 'justanarthur', name: 'justAnArthur', installation_id: 8 },
      { id: 'acc-uteg', slug: 'utegsk', name: 'utegsk', installation_id: 7 }, // 0013 names an account after its login
    ])
    expect(await all(db, 'select account_id, user_id, role, source, default_worker from membership order by account_id, user_id')).toEqual([
      { account_id: 'acc-arthur', user_id: 'arthur', role: 'owner', source: 'github', default_worker: null },
      { account_id: 'acc-uteg', user_id: 'arthur', role: 'owner', source: 'github', default_worker: 'm1:w1' },
      { account_id: 'acc-uteg', user_id: 'teammate', role: 'member', source: 'invite', default_worker: null },
    ])
    expect(await all(db, 'select account_id, github_login from invite')).toEqual([{ account_id: 'acc-uteg', github_login: 'someone' }])
    expect(await all(db, 'select account_id, pack from adoption order by pack')).toEqual([
      { account_id: 'acc-uteg', pack: 'brand' },
      { account_id: 'acc-uteg', pack: 'seo' },
    ])
    expect(await all(db, 'select account_id, repo from pack_source')).toEqual([{ account_id: 'acc-uteg', repo: 'utegsk/standards' }])
  })

  test('each repo with its websites is a business; a website of no repo is one alone; a slug an account has gets the account in front', async () => {
    const businesses = await all<{ slug: string; name: string; account_id: string; context_md: string; nightly: boolean; assets: string[] }>(
      db,
      `select b.slug, b.name, b.account_id, b.context_md, b.nightly, array_agg(a.slug order by a.kind, a.slug) assets
       from business b join asset a on a.business_id = b.id group by b.id order by b.slug`,
    )
    expect(businesses.map(({ slug, name, account_id, assets }) => ({ slug, name, account_id, assets }))).toEqual([
      { slug: 'camasys', name: 'camasys', account_id: 'acc-uteg', assets: ['camasys', 'camasys-site'] },
      {
        slug: 'infinity-forwarding-www',
        name: 'infinity-forwarding-www',
        account_id: 'acc-uteg',
        assets: ['infinity-forwarding-www', 'infinityforwarding-eu-site'],
      },
      { slug: 'just-agents', name: 'just-agents', account_id: 'acc-arthur', assets: ['just-agents'] },
      { slug: 'justanarthur-justanarthur', name: 'justanarthur', account_id: 'acc-arthur', assets: ['justanarthur'] },
      { slug: 'old-uteg-sk', name: 'old.uteg.sk', account_id: 'acc-uteg', assets: ['old-uteg-sk-site'] },
      { slug: 'uteg-api', name: 'uteg-api', account_id: 'acc-uteg', assets: ['uteg-api'] },
      { slug: 'uteg-www', name: 'uteg-www', account_id: 'acc-uteg', assets: ['uteg-www', 'uteg-sk-site'] },
    ])
    // The account's context and nightly switch went to each of its businesses.
    expect(new Set(businesses.filter(b => b.account_id === 'acc-uteg').map(b => `${b.context_md}|${b.nightly}`))).toEqual(
      new Set(['We build web sites for Slovak firms.|false']),
    )
    expect(await all(db, `select count(*)::int n from information_schema.columns where table_name = 'asset' and column_name = 'parent_id'`)).toEqual([{ n: 0 }])
  })

  test('results and cells stay; each run goes to the business it checked, split where it checked several', async () => {
    expect((await all<{ n: number }>(db, 'select count(*)::int n from result'))[0]!.n).toBe(before.results)
    expect((await all<{ n: number }>(db, 'select count(*)::int n from cell'))[0]!.n).toBe(before.cells)
    const runs = await all<{ id: string; slug: string; assets: string[]; results: number; state: string }>(
      db,
      `select c.id, b.slug, c.assets, c.state, (select count(*)::int from result r where r.check_run_id = c.id) results
       from check_run c join business b on b.id = c.business_id order by c.created_at, b.slug`,
    )
    // The full run: camasys held most of its results and keeps its id; the others it checked got copies with theirs.
    const copiesOf = async (run: string) =>
      all<{ slug: string; results: number }>(
        db,
        `select b.slug, (select count(*)::int from result r where r.check_run_id = c.id) results from check_run c join business b on b.id = c.business_id
         where c.id = '${run}' or c.id = md5('check_run:${run}:' || b.id)::uuid::text order by b.slug`,
      )
    expect(runs.find(run => run.id === 'run-full')).toMatchObject({ slug: 'camasys', results: 3 })
    expect(await copiesOf('run-full')).toEqual([
      { slug: 'camasys', results: 3 },
      { slug: 'old-uteg-sk', results: 1 },
      { slug: 'uteg-www', results: 1 },
    ])
    // A re-check of one cell stays one run.
    expect(runs.find(run => run.id === 'run-cell')).toMatchObject({ slug: 'camasys', assets: ['camasys-site'], results: 1 })
    // The nightly run named two businesses' assets: each keeps the ones that are its own.
    expect(runs.filter(run => run.id === 'run-nightly' || run.assets.includes('uteg-api')).map(run => [run.slug, run.assets, run.results])).toEqual([
      ['uteg-api', ['uteg-api'], 0],
      ['uteg-www', ['uteg-www', 'uteg-sk-site'], 1],
    ])
    // A failed run that stored nothing on every asset: each business of the account has it.
    expect(runs.filter(run => run.state === 'failed').map(run => run.slug)).toEqual([
      'camasys',
      'infinity-forwarding-www',
      'old-uteg-sk',
      'uteg-api',
      'uteg-www',
    ])
    expect(runs.find(run => run.id === 'run-arthur')).toMatchObject({ slug: 'just-agents', results: 1 })
    // The run of an account with no assets left had nothing to keep.
    expect(runs.some(run => run.id === 'run-gone')).toBe(false)
    // Every result is under a run of its asset's business.
    expect(
      await all(
        db,
        'select count(*)::int n from result r join check_run c on c.id = r.check_run_id join asset a on a.id = r.asset_id where c.business_id <> a.business_id',
      ),
    ).toEqual([{ n: 0 }])
  })

  test('waivers: one asset’s goes with it, an account-wide one to each business; fix runs and switches go with their asset', async () => {
    expect(
      await all(
        db,
        `select b.slug, a.slug asset, w.item from waiver w join business b on b.id = w.business_id left join asset a on a.id = w.asset_id order by w.item, b.slug`,
      ),
    ).toEqual([
      { slug: 'camasys', asset: 'camasys-site', item: 'brand/favicon' },
      ...['camasys', 'infinity-forwarding-www', 'old-uteg-sk', 'uteg-api', 'uteg-www'].map(slug => ({ slug, asset: null, item: 'seo/sitemap' })),
    ])
    expect(await all(db, 'select b.slug from fix_run f join business b on b.id = f.business_id')).toEqual([{ slug: 'camasys' }])
    expect(await all(db, `select asset_id, key, "on" from asset_standard`)).toEqual([{ asset_id: 's-camasys', key: 'seo/canonical', on: false }])
  })

  test('the database matches the schema the app is built against', async () => {
    // Every migration has run: the newest snapshot is the schema.
    const { entries } = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }
    const snapshot = JSON.parse(readFileSync(join(folder, `meta/${entries.at(-1)!.tag.slice(0, 4)}_snapshot.json`), 'utf8')) as {
      tables: Record<
        string,
        {
          name: string
          columns: Record<string, { notNull: boolean }>
          foreignKeys: Record<string, unknown>
          compositePrimaryKeys: Record<string, unknown>
          uniqueConstraints: Record<string, unknown>
          indexes: Record<string, unknown>
        }
      >
    }
    const columns = await all<{ table_name: string; column_name: string; is_nullable: string }>(
      db,
      `select table_name, column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name <> '__drizzle_migrations'`,
    )
    const constraints = new Set(
      (await all<{ conname: string }>(db, `select conname from pg_constraint join pg_namespace n on n.oid = connamespace where n.nspname = 'public'`)).map(
        row => row.conname,
      ),
    )
    const indexes = new Set((await all<{ indexname: string }>(db, `select indexname from pg_indexes where schemaname = 'public'`)).map(row => row.indexname))
    const expected: string[] = []
    const actual = columns.map(c => `${c.table_name}.${c.column_name}${c.is_nullable === 'NO' ? ' not null' : ''}`).sort()
    for (const table of Object.values(snapshot.tables)) {
      for (const [name, column] of Object.entries(table.columns)) expected.push(`${table.name}.${name}${column.notNull ? ' not null' : ''}`)
      for (const name of [...Object.keys(table.foreignKeys), ...Object.keys(table.compositePrimaryKeys), ...Object.keys(table.uniqueConstraints)])
        expect(constraints.has(name) ? name : `missing constraint ${name}`).toBe(name)
      for (const name of Object.keys(table.indexes)) expect(indexes.has(name) ? name : `missing index ${name}`).toBe(name)
    }
    expect(actual).toEqual(expected.sort())
  })

  test('run again, it changes nothing', async () => {
    const snapshot = async () =>
      all(db, 'select b.slug, count(a.id)::int assets from business b left join asset a on a.business_id = b.id group by b.slug order by b.slug')
    const first = await snapshot()
    await db.execute(sql.raw(readFileSync(join(folder, `${MIGRATION}.sql`), 'utf8')))
    expect(await snapshot()).toEqual(first)
  })
})
