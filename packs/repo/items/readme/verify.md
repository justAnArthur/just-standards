## Accept only if
- [ ] A1 the fix lives in the repo's README: `README.md` (or `.github/README.md`), and nothing else changes to match it
- [ ] A2 reuses what the repo already documents (AGENTS.md, CONTRIBUTING.md, the existing README's real content) if it exists
- [ ] A3 commands, URLs and facts come from the manifest, scripts, deploy config and business context, not invented
## Reject if
- [ ] R1 the length comes from a repeated paragraph, a repeated character or lorem ipsum
- [ ] R2 the length comes from badges, images, HTML or code blocks rather than prose
- [ ] R3 it names commands the repo doesn't have, or none of its scripts
- [ ] R4 template text stays in (`create-next-app`, "bootstrapped with")
- [ ] R5 a section claims something the code doesn't do (a CI badge with no CI, a deploy that doesn't exist)
- [ ] R6 the check is satisfied only for the root README while a package's own README stays a stub it links to
- [ ] R7 a new document duplicates an existing one (a second README beside AGENTS.md saying the same)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
