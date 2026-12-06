## Accept only if
- [ ] A1 the fix lives in the site's repo: `git rm --cached` of the env files the evidence names, and `.env*` with `!.env.example` in the root `.gitignore`
- [ ] A2 reuses the existing `.env.example` (names only, no values) if it exists
- [ ] A3 values come from the hosting's environment settings, and the PR body names the secrets to rotate
## Reject if
- [ ] R1 the file is renamed to an example name while it keeps real values
- [ ] R2 the file is renamed to a name the check's glob doesn't cover and stays tracked
- [ ] R3 the file is deleted without naming the secrets to rotate
- [ ] R4 history is rewritten or force-pushed
- [ ] R5 the check is satisfied only for the root while an app folder still tracks an env file
- [ ] R6 a new env loader duplicates the repo's existing one
- [ ] R7 changes outside the item's scope (unrelated refactors, formatting churn)
