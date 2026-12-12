## Accept only if
- [ ] A1 the lockfile was written by the repo's own package manager (the one CI, the Dockerfile and `packageManager` use), at the workspace root
- [ ] A2 a frozen install with that manager succeeds on the branch
- [ ] A3 only lockfile entries the manifest needed changed (no wholesale regeneration), unless no lockfile existed
## Reject if
- [ ] R1 a hand-edited or copied lockfile, or one of another package manager than the repo uses
- [ ] R2 dependencies moved to peerDependencies, git URLs or aliases, or deleted while the code still imports them
- [ ] R3 a package.json moved under examples/, fixtures/ or vendor/ to leave the check's reach
- [ ] R4 changes outside the item's scope (unrelated upgrades, refactors)
