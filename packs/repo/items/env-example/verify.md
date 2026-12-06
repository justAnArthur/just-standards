## Accept only if
- [ ] A1 the fix lives in the env templates: `.env.example` (one per app with its own environment)
- [ ] A2 reuses the repo's env schema (a zod `env()`, `createEnv`) as the list of names if it exists
- [ ] A3 names come from the code that reads them and values are placeholders or safe local defaults, never real values
## Reject if
- [ ] R1 a real `.env` (or dashboard values) is copied into the example
- [ ] R2 names nothing reads are listed to look complete, or names have no comment saying what they are for
- [ ] R3 code is changed to read variables through a computed key so the check can't see them
- [ ] R4 the check is satisfied only for the root app while another app's variables stay unlisted
- [ ] R5 a new helper duplicates an existing one (a second env schema beside the repo's own)
- [ ] R6 changes outside the item's scope (unrelated refactors, formatting churn)
