## Accept only if
- [ ] A1 the fix lives in the site's root layout and response headers (`app/layout.*`, `next.config.*` headers, server config), or the toolkit's shared layout
- [ ] A2 reuses the framework's own charset meta (Next writes `<meta charSet>`) and existing header config if it exists
- [ ] A3 values come from UTF-8 bytes in the templates and data files, not literals
## Reject if
- [ ] R1.1 `<meta charset>` added to the home page's template only
- [ ] R1.2 UTF-8 declared over bytes still in another encoding
- [ ] R1.3 non-ASCII characters stripped so the bytes happen to be valid
- [ ] R1.4 a second, conflicting charset declaration
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
