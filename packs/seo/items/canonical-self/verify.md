## Accept only if
- [ ] A1 the fix lives in the site's metadata (`metadataBase` and `alternates.canonical` in layouts and `generateMetadata`, the Astro layout's `<head>`), or in the shared toolkit's (payload-www) metadata builder when the site uses it
- [ ] A2 reuses the site's URL or canonical helper if it exists, the same one the sitemap uses
- [ ] A3 values come from the route's path (and locale) and the production origin (`metadataBase`, `site`, the origin env variable), not the request URL or literals
## Reject if
- [ ] R1 the canonical is built from the request URL or host, query and all
- [ ] R2 the canonical carries a query string or tracking parameters
- [ ] R3 one canonical (the home page, a layout's `canonical: '/'`) is inherited by every page
- [ ] R4 a second canonical tag is added beside a wrong one instead of replacing it
- [ ] R5 pages are dropped from the sitemap so their canonical isn't read
- [ ] R6 the check is satisfied only for the checked pages / UA
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
