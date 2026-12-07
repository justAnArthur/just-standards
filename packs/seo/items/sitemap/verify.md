## Accept only if
- [ ] A1 the fix lives in the site's sitemap route (`app/sitemap.ts`, `app/**/sitemap.xml/route.ts`, the Astro sitemap integration's config), or in the shared toolkit's (payload-www) sitemap generator when the site uses it; a wrong slug is fixed in the CMS document with a redirect
- [ ] A2 reuses the helper that builds the canonical URL, so the sitemap and the canonical spell each page alike
- [ ] A3 values come from the real routes, the published CMS documents and the production origin env variable, not a hand-kept list of URLs
## Reject if
- [ ] R1 the sitemap lists a fixed handful of URLs (the home page alone) while the site links to more pages
- [ ] R2 linked pages get `noindex`, a canonical elsewhere or a robots.txt `Disallow` only so they needn't be listed
- [ ] R3 a page is listed under several spellings (slash, case, query) to cover whatever the crawl finds
- [ ] R4 URLs are rewritten in the sitemap only, while the pages still answer at the old spelling or redirect
- [ ] R5 the sitemap's origin is built from the request host
- [ ] R6 the check is satisfied only for the checked pages / UA
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
