## Accept only if
- [ ] A1 the fix lives in the repo that declares the dependency: `package.json` and its lockfile (`bun.lock`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), or `overrides`/`resolutions` with a comment naming the advisory
- [ ] A2 reuses the repo's package manager (the one whose lockfile is committed) and its existing `overrides` block if it has one
- [ ] A3 versions come from the advisory's fixed version in OSV (`https://osv.dev/vulnerability/<id>`), within the dependency's major, not a guessed literal
## Reject if
- [ ] R1 the lockfile is deleted, untracked or regenerated whole
- [ ] R2 the dependency is moved under an ignored folder or a nested app to hide it from the audit
- [ ] R3 an override pins a version that is not a fixed one, or crosses a major the dependent doesn't support
- [ ] R4 a production dependency is moved to `devDependencies` to downgrade a finding
- [ ] R5 the dependency is pointed at a git URL or tarball so OSV can't match it
- [ ] R6 the check is satisfied only for one lockfile while another still pins the vulnerable version
- [ ] R7 a new script or helper duplicates what the package manager's `overrides` already does
- [ ] R8 changes outside the item's scope (unrelated upgrades, refactors, formatting churn)
