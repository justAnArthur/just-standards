## Done when
The schema of every collection, global and block is captured in committed migrations under
`src/migrations/` (each schema migration made by `payload migrate:create`, with its schema snapshot; every migration with
its line in `index.ts`), and the deploy runs them before the build (`prodMigrations` in the db adapter, or `payload migrate`
in a script the build, the deploy, `ci`, CI or the Dockerfile runs, directly or through a wrapper such as
`node scripts/migrate-locked.mjs` that spawns it). Against a local database, `payload migrate:create` then finds no schema
change to write.

A schema migration is one with DDL outside `down()`: `CREATE`/`ALTER`/`DROP TABLE|TYPE|INDEX`, `ADD`/`DROP`/`RENAME COLUMN`,
`ADD CONSTRAINT`, as `migrate:create` writes them in ``db.execute(sql`...`)``. A data migration (content through the local
API, or SQL `UPDATE`/`INSERT`/`DELETE` only) needs no snapshot: `migrate:create` writes none for it, and a copy of the
previous one says nothing. Write SQL keywords in upper case; the check reads them so.

## Make what is missing
- Run `payload migrate:create <name>` against an empty local database (don't mix `push` and migrations on the same local database: Payload warns); commit the `.ts` and `.json`.
- A data change gets its own migration (`payload migrate:create <name>`, then write `up()` with the local API); commit
  the `.ts` and its `index.ts` line, without a snapshot. Keep schema and data changes in separate migrations.
- For an existing production database, the first migration must match what `push` already created: create it from the
  current schema and say in the summary that it must be marked as run (`payload migrate` sees it as applied only after that).
- Use the existing local Postgres; a database of its own is named `tmp_<task>_<yyyymmdd>` and dropped when done.

## Hand off only when
Marking the baseline migration as run on the production database: a person with access does it.

## Owning layer
- **Payload + Next site:** `src/migrations/` (each `.ts` with its line in `index.ts`, and a schema migration with its `.json` snapshot), the db adapter's `push` and `prodMigrations`, and the build or deploy script.
- **Toolkit (payload-www):** a schema change made by the toolkit ships its own migration in the toolkit; the site regenerates its migration after upgrading.
- **Infra / person:** marking a baseline migration as run on the production database.

## Forbidden shortcuts
- One empty migration file (`up() {}`) committed to satisfy "a migrations folder exists".
- A schema migration written by hand without the schema snapshot `payload migrate:create` writes.
- A copied or empty snapshot beside a data migration, or DDL written in lower case to slip past the check.
- A `migrate` script the build, deploy, CI or Dockerfile never runs.
- `prodMigrations: []`, or a deploy that runs with `NODE_ENV` other than `production` (then `push` runs there).

## Don't
- Don't edit a migration that already ran anywhere; add a new one.
- Don't copy a production database to test.
