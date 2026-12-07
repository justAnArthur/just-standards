## Accept only if
- [ ] A1 the fix lives in the site's robots and sitemap routes (`app/robots.ts`, `app/robots.txt/route.ts`, `public/robots.txt`, `app/sitemap.ts`), or in the shared toolkit's (payload-www) robots/sitemap generator when the site uses it
- [ ] A2 reuses the framework's robots and sitemap conventions (`MetadataRoute.Robots`, `@astrojs/sitemap`) and the site's existing origin helper if they exist
- [ ] A3 values come from the production origin env variable (`NEXT_PUBLIC_SERVER_URL`, `metadataBase`, `site`) and the real routes and published CMS documents, not literals
## Reject if
- [ ] R1 a `Sitemap:` line names a URL that doesn't answer a real urlset or sitemap index
- [ ] R2 a crawler-specific group (Googlebot, Bingbot) still disallows `/` or a listed page
- [ ] R3 robots.txt is served by a catch-all page route rather than its own route or file
- [ ] R4 private-path `Disallow` rules are dropped, or public pages removed from the sitemap, just to clear the "disallowed" finding
- [ ] R5 robots.txt or the sitemap differs by user agent or host
- [ ] R6 the check is satisfied only for the checked pages / UA
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
