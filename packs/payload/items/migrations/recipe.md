## Done when
`push` is off, the schema of every collection, global and block is captured in committed migrations under
`src/migrations/` (each made by `payload migrate:create`, with its schema snapshot and its line in `index.ts`), and the
deploy runs them before the build (`prodMigrations` in the db adapter, or `payload migrate` in a script the build, the
deploy, CI or the Dockerfile runs). Against a local database, `payload migrate:create` then finds no schema change to write.

## Make what is missing
- Turn `push` off and run `payload migrate:create <name>` against an empty local database; commit the `.ts` and `.json`.
- For an existing production database, the first migration must match what `push` already created: create it from the
  current schema and say in the summary that it must be marked as run (`payload migrate` sees it as applied only after that).
- Use the existing local Postgres; a database of its own is named `tmp_<task>_<yyyymmdd>` and dropped when done.

## Hand off only when
Marking the baseline migration as run on the production database: a person with access does it.

## Owning layer
- **Payload + Next site:** `src/migrations/` (each `.ts` with its `.json` snapshot and its line in `index.ts`), the db adapter's `push` and `prodMigrations`, and the build or deploy script.
- **Toolkit (payload-www):** a schema change made by the toolkit ships its own migration in the toolkit; the site regenerates its migration after upgrading.
- **Infra / person:** marking a baseline migration as run on the production database.

## Forbidden shortcuts
- One empty migration file (`up() {}`) committed to satisfy "a migrations folder exists".
- A migration written by hand without the schema snapshot `payload migrate:create` writes.
- A `migrate` script the build, deploy, CI or Dockerfile never runs.
- `prodMigrations: []`, or `push` left on behind an environment check that is true in production.

## Don't
- Don't edit a migration that already ran anywhere; add a new one.
- Don't copy a production database to test.
