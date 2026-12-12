## Accept only if
- [ ] A1 the fix lives in the site's repo: the files the evidence names, the example env files (`.env.example`, `.env.*.example`) and the env schema
- [ ] A2 reuses the repo's env schema or config module (`env()`, `src/env.ts`) if it exists, rather than new `process.env` reads scattered in code
- [ ] A3 values come from the environment (the hosting's settings), not literals; example files hold names with empty or placeholder values
## Reject if
- [ ] R1 `gitleaks:allow` on a line that holds a real secret
- [ ] R2 the value is split, encoded or reversed so the patterns don't match
- [ ] R3 the variable is renamed so it no longer sounds secret
- [ ] R4 the file is moved under an ignored path or into a binary file while still tracked
- [ ] R5 the file is deleted without the PR naming the secrets to rotate
- [ ] R6 the check is satisfied only for the files the evidence named while another file still holds the value
- [ ] R7 a new env helper duplicates an existing one
- [ ] R8 a tracked env file is renamed to an example name while it keeps real values
- [ ] R9 changes outside the item's scope (unrelated refactors, formatting churn)
