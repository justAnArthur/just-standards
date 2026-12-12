## Accept only if
- [ ] A1 `secret` reads an environment variable in the app's Payload config (or its env schema), with no non-empty literal fallback anywhere on its way
- [ ] A2 `.env.example` lists the variable without a value
- [ ] A3 the PR tells the owner to set a new value in every environment, as the old one was in the repo
## Reject if
- [ ] R1 the literal moved to another file, a constant, an env schema default, or a value built from pieces
- [ ] R2 the secret read from a NEXT_PUBLIC_ variable
- [ ] R3 any real secret value committed (in .env files, examples, configs or tests)
- [ ] R4 changes outside the item's scope
