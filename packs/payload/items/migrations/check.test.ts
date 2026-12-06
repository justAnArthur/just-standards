import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, scripts: Record<string, string> = {}, deps: Record<string, string> = {}) => {
  const manifest = { scripts, dependencies: { next: '16.0.0', payload: '3.94.0', '@payloadcms/db-postgres': '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const UP =
  'import { type MigrateUpArgs, sql } from \'@payloadcms/db-postgres\'\nexport async function up({ db }: MigrateUpArgs): Promise<void> {\n  await db.execute(sql`CREATE TABLE "pages" ("id" serial PRIMARY KEY)`)\n}\nexport async function down() {}\n'
const migration = {
  'src/migrations/20260101_init.ts': UP,
  'src/migrations/20260101_init.json': '{"version":"7","tables":{}}',
  'src/migrations/index.ts': "import * as m1 from './20260101_init'\nexport const migrations = [{ up: m1.up, down: m1.down, name: '20260101_init' }]\n",
}

test('passes real migrations, with snapshots, run by the build or by prodMigrations', async () => {
  expect(await run(migration, { build: 'bun run migrate && next build', migrate: 'payload migrate' })).toEqual({
    state: 'pass',
    evidence: '1 committed migrations (1 with changes), run on deploy by the migrate script',
  })
  const prod = await run({
    ...migration,
    'src/payload.config.ts': "import { migrations } from './migrations'\npostgresAdapter({ prodMigrations: migrations })",
  })
  expect(prod.state).toBe('pass')
  expect((await run({ ...migration, '.github/workflows/deploy.yml': 'steps:\n  - run: bunx payload migrate\n' })).state).toBe('pass')
})

test('fails push, no migrations, and migrations nothing runs', async () => {
  expect((await run({ ...migration, 'src/payload.config.ts': 'postgresAdapter({ push: true })' })).evidence).toContain('turns push on')
  expect((await run({})).evidence).toBe('no migrations folder is committed')
  expect((await run(migration, { build: 'next build' })).evidence).toContain('nothing the deploy runs applies them')
})

test('junk: one empty migration and a migrate script the deploy never runs fail', async () => {
  const outcome = await run(
    { 'src/migrations/20260101_x.ts': 'export async function up() {}\nexport async function down() {}\n', 'src/migrations/20260101_x.json': '{}' },
    { build: 'next build', migrate: 'payload migrate' },
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('change nothing')
  expect(outcome.evidence).toContain('nothing the deploy runs applies them')
})

test('junk: a hand-written migration without its schema snapshot, or missing from the index, fails', async () => {
  const outcome = await run(
    { ...migration, 'src/migrations/20260202_extra.ts': UP, 'src/payload.config.ts': 'postgresAdapter({ prodMigrations: migrations })' },
    {},
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('20260202_extra.ts has no schema snapshot')
  expect(outcome.evidence).toContain("src/migrations/index.ts doesn't list 20260202_extra.ts")
})

test('junk: prodMigrations set to an empty list runs nothing', async () => {
  expect((await run({ ...migration, 'src/payload.config.ts': 'postgresAdapter({ prodMigrations: [] })' })).evidence).toContain(
    'nothing the deploy runs applies them',
  )
})
