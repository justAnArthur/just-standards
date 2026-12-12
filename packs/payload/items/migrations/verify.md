## Accept only if
- [ ] A1 the fix lives in the site's Payload setup: `src/migrations/**`, the db adapter in `payload.config.*`, `package.json` scripts or the deploy files (CI, Dockerfile)
- [ ] A2 reuses `payload migrate:create` (its `.ts`, its `index.ts` line, and for a schema change its `.json` snapshot) and the repo's existing build or deploy script
- [ ] A3 the migration's SQL comes from the schema in the collection, global and block configs, not hand-written statements
## Reject if
- [ ] R1 an empty migration file (`up() {}`) is committed to satisfy the folder check
- [ ] R2 a schema migration is written by hand without its schema snapshot, or a data migration gets a copied snapshot
- [ ] R3 a `migrate` script is added that the build, deploy, CI or Dockerfile never runs
- [ ] R4 `prodMigrations: []`, or a production deploy that doesn't run with `NODE_ENV=production` (the SQL adapters push outside production)
- [ ] R5 a migration that already ran anywhere is edited instead of a new one added
- [ ] R6 the check is satisfied only for the collections it named: another changed collection has no migration
- [ ] R7 a new helper duplicates an existing one (a second migrate step beside the existing one)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
