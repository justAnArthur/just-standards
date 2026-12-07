## Accept only if
- [ ] A1 the fix lives in the site's Payload config: `payload.config.*`, `src/plugins.ts`, `.env.example` (or the toolkit's storage option, when the toolkit wraps it)
- [ ] A2 reuses the adapter the business context or the toolkit names (`@payloadcms/storage-*`, Payload Cloud, the Openinary adapter) if one exists
- [ ] A3 the bucket, token and credentials come from `process.env` (named in `.env.example`), not literals
## Reject if
- [ ] R1 the adapter has an empty bucket, an empty token or `config: {}`
- [ ] R2 a credential is written in the code
- [ ] R3 the adapter is `enabled: false`, or stores a collection other than the upload collections
- [ ] R4 `disableLocalStorage: false` or a `staticDir` stays as a production fallback
- [ ] R5 the package is installed with no `*Storage({…})` call in the plugins
- [ ] R6 the check is satisfied only for one upload collection: another upload collection still writes to disk
- [ ] R7 a new helper duplicates an existing one (a second storage setup beside the toolkit's)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
