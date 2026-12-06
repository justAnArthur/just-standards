## Accept only if
- [ ] A1 the fix lives in the site: `app/**` segments and the data functions they await (`src/lib/**`, the repo's query helpers)
- [ ] A2 reuses the repo's existing query helper (the `payload.find` wrapper, the fetch client) and its cache tags if they exist
- [ ] A3 cache lifetimes and tags come from what the segment config said and the CMS's revalidation tags, not new literals
## Reject if
- [ ] R1 `cacheComponents` is turned off or removed
- [ ] R2 segment config survives as `export { dynamic }` or a re-export from another file
- [ ] R3 a request read moves into a helper the cached function still calls
- [ ] R4 `'use cache'` is removed, or `'use cache: private'` added without a reason in a comment
- [ ] R5 a cookie store or headers object is passed into a cached function
- [ ] R6 the check is satisfied only for the files it named: other segments or cached functions keep the same pattern
- [ ] R7 a new helper duplicates an existing one (a second query helper beside the repo's own)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
