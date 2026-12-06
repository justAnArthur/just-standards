## Accept only if
- [ ] A1 the fix lives in `.gitleaksignore` at the repo root (one fingerprint per finding, each with a comment saying rotated on a date or why it is a false positive), plus moving any value still in the tree into the environment
- [ ] A2 reuses the existing `.gitleaksignore` and the repo's env schema if they exist
- [ ] A3 each "rotated" comment comes from the person's confirmation in the run or the PR, not from the worker
## Reject if
- [ ] R1 a fingerprint is listed for a real secret that has not been rotated
- [ ] R2 a `.gitleaks.toml` allowlist hides a whole rule, path or commit range
- [ ] R3 `gitleaks:allow` sits on a line that holds a real secret
- [ ] R4 the branch or tag holding the commit is deleted instead of rotating the secret
- [ ] R5 history is rewritten or force-pushed
- [ ] R6 the check is satisfied only for HEAD while another branch or tag still holds an unlisted finding
- [ ] R7 a new secret-scanning script duplicates gitleaks
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
