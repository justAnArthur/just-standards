## Accept only if
- [ ] A1 the fix lives in the site: the code reading the variable (moved to a Server Component, a route handler or a `server-only` module), `next.config` `env`, and the tracked env templates
- [ ] A2 reuses the repo's env reader (`env()`, a zod schema, `server-only` helpers) if it exists
- [ ] A3 values come from the host's environment settings, not literals in the repo; the PR names any key that leaked and must be rotated
## Reject if
- [ ] R1 a secret is renamed to an innocent `NEXT_PUBLIC_` name and still holds the secret
- [ ] R2 a public name takes a server secret's value (`NEXT_PUBLIC_X=${SECRET}`, `NEXT_PUBLIC_X: process.env.SECRET`)
- [ ] R3 a secret is inlined through next.config's `env` option
- [ ] R4 a server variable is made non-empty in a Client Component by inlining a secret
- [ ] R5 the env template line is deleted while the client still needs the value
- [ ] R6 the check is satisfied only for the files it named: other files still read the same secret on the client
- [ ] R7 a new helper duplicates an existing one (a second env reader beside the repo's own)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
