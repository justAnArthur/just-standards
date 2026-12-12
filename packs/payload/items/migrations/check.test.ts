import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, scripts: Record<string, string> = {}, deps: Record<string, string | undefined> = {}) => {
  // an undefined dependency is left out (JSON drops it): the default postgres adapter removed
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

test('fails no migrations, and migrations nothing runs', async () => {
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
  expect(outcome.evidence).toContain('20260202_extra.ts changes the schema but has no schema snapshot')
  expect(outcome.evidence).toContain("src/migrations/index.ts doesn't list 20260202_extra.ts")
})

const LOCAL_API =
  "import type { MigrateUpArgs } from '@payloadcms/db-postgres'\nexport async function up({ payload }: MigrateUpArgs): Promise<void> {\n  await payload.update({ collection: 'pages', where: { slug: { equals: 'home' } }, data: { title: 'Create a table of prices' } })\n}\nexport async function down() {}\n"
const SQL_DATA =
  'import { type MigrateUpArgs, type MigrateDownArgs, sql } from \'@payloadcms/db-postgres\'\nexport async function up({ db }: MigrateUpArgs): Promise<void> {\n  await db.execute(sql`UPDATE "pages" SET "slug" = NULL WHERE "slug" = \'\'`)\n  await db.execute(sql`INSERT INTO "redirects" ("from", "to") VALUES (\'/a\', \'/b\')`)\n}\nexport async function down({ db }: MigrateDownArgs): Promise<void> {\n  await db.execute(sql`ALTER TABLE "pages" DROP COLUMN IF EXISTS "legacy"`)\n}\n'
const withData = {
  ...migration,
  'src/migrations/20260301_home_title.ts': LOCAL_API,
  'src/migrations/20260302_empty_slugs.ts': SQL_DATA,
  'src/migrations/index.ts':
    "import * as m1 from './20260101_init'\nimport * as m2 from './20260301_home_title'\nimport * as m3 from './20260302_empty_slugs'\nexport const migrations = [m1, m2, m3] // 20260101_init 20260301_home_title 20260302_empty_slugs\n",
}
const prodMigrations = { 'src/payload.config.ts': "import { migrations } from './migrations'\npostgresAdapter({ prodMigrations: migrations })" }

test('a data-only migration (local API, or SQL UPDATE/INSERT) needs no schema snapshot', async () => {
  expect(await run({ ...withData, ...prodMigrations })).toEqual({
    state: 'pass',
    evidence: '3 committed migrations (3 with changes), run on deploy by prodMigrations',
  })
})

test('junk: a schema migration without its snapshot fails beside data-only ones', async () => {
  const { 'src/migrations/20260101_init.json': _snapshot, ...unsnapshotted } = withData
  const outcome = await run({ ...unsnapshotted, ...prodMigrations })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toBe('20260101_init.ts changes the schema but has no schema snapshot beside it: write schema migrations with payload migrate:create')
})

test('a wrapper script that runs payload migrate counts: by its arguments, or by the file it runs', async () => {
  const byArgs = await run(migration, { ci: 'node scripts/migrate-locked.mjs payload migrate && pnpm run build', build: 'next build' })
  expect(byArgs.evidence).toBe('1 committed migrations (1 with changes), run on deploy by the ci script')
  const wrapper =
    "// takes a lease, then runs payload migrate\nimport { spawn } from 'node:child_process'\nspawn('pnpm', ['exec', 'payload', 'migrate'], { stdio: 'inherit' })\n"
  const byFile = await run(
    { ...migration, 'scripts/migrate-locked.mjs': wrapper },
    { build: 'node --conditions=react-server ./scripts/migrate-locked.mjs && next build' },
  )
  expect(byFile.evidence).toBe('1 committed migrations (1 with changes), run on deploy by the build script')
})

test('junk: a wrapper that only mentions payload migrate in a comment runs nothing', async () => {
  const outcome = await run(
    { ...migration, 'scripts/migrate-locked.mjs': "// runs payload migrate one day\nconsole.log('payload', 'generate')\n" },
    { build: 'node scripts/migrate-locked.mjs && next build' },
  )
  expect(outcome.evidence).toContain('nothing the deploy runs applies them')
})

test('junk: prodMigrations set to an empty list runs nothing', async () => {
  expect((await run({ ...migration, 'src/payload.config.ts': 'postgresAdapter({ prodMigrations: [] })' })).evidence).toContain(
    'nothing the deploy runs applies them',
  )
})

test('push: true is no finding: the SQL adapters push only outside production (db-postgres connect.ts); committed migrations still count', async () => {
  const pushed = { ...migration, 'src/payload.config.ts': 'postgresAdapter({ push: true })' }
  expect(await run(pushed, { build: 'payload migrate && next build' })).toMatchObject({ state: 'pass' })
  expect((await run({ 'src/payload.config.ts': 'postgresAdapter({ push: true })' })).evidence).toBe('no migrations folder is committed')
})

test('a workflow that runs a package script that migrates counts (precision corpus, 2026-12-12)', async () => {
  const workflow = { ...migration, '.github/workflows/migrate.yml': 'jobs:\n  migrate:\n    steps:\n      - run: pnpm db:migrate\n' }
  expect(await run(workflow, { build: 'next build', 'db:migrate': 'payload migrate' })).toMatchObject({
    state: 'pass',
    evidence: expect.stringContaining('the db:migrate script'),
  })
  // junk: a workflow running a script that doesn't migrate doesn't count
  expect(await run(workflow, { build: 'next build', 'db:migrate': 'echo skipped' })).toMatchObject({ state: 'fail' })
})

test('a MongoDB app is na: there is no SQL schema to migrate', async () => {
  const outcome = await run({}, {}, { '@payloadcms/db-postgres': undefined, '@payloadcms/db-mongodb': '3.94.0' })
  expect(outcome).toMatchObject({ state: 'na', evidence: expect.stringContaining('MongoDB') })
})
