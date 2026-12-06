## Accept only if
- [ ] A1 the fix lives in what is published and how: `public/`, the build output config, `.dockerignore`, `Dockerfile`, the static host's root, the proxy config, or the app's `middleware.ts`/`proxy.ts`
- [ ] A2 reuses the existing middleware or proxy rules if there are any, extending them rather than adding a second layer
- [ ] A3 the blocked set is a pattern (dotfiles except `/.well-known`, backup suffixes), not a list of the probed names; served secrets are listed by variable name for rotation
## Reject if
- [ ] R1 only the probed names are blocked while copies or other backups stay served
- [ ] R2 the check is satisfied only for the checked pages / UA: blocking by user agent or by request pattern
- [ ] R3 a new helper duplicates an existing one (a second middleware beside the existing one)
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 the paths answer 200 with an empty or "forbidden" body instead of 404 or 403
- [ ] R6 a served secret is removed from history but not named for rotation
