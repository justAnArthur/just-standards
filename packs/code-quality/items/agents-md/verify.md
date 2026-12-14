## Accept only if
- [ ] A1 the fix lives in the site's repo: the root `AGENTS.md` (and `CLAUDE.md` as `@AGENTS.md`), not `.github/AGENTS.md`
- [ ] A2 reuses the existing `AGENTS.md`/`CLAUDE.md`, editing it rather than writing a second one
- [ ] A4 in a monorepo, each app's nearest instruction file (its own, or the root's naming it) gives that app's commands
- [ ] A3 commands come from the repo's `package.json` scripts, lockfile, Makefile and workflows, and each was run (or needs a secret, said so)
## Reject if
- [ ] R1 a command copied from a template that the repo doesn't have, or with the wrong package manager
- [ ] R2 an empty script (`true`, `echo ok`) added so a command resolves
- [ ] R3 commands moved into prose, a non-shell block or an imported file to dodge the check
- [ ] R4 the doc is satisfied only for the tasks the check counts while the setup an agent needs (env vars, database, seed) is missing
- [ ] R5 a new doc duplicates an existing one (README pasted, a second agents file)
- [ ] R6 changes outside the item's scope (unrelated refactors, formatting churn)
