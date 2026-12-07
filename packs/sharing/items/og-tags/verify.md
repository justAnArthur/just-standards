## Accept only if
- [ ] A1 the fix lives in the site's metadata (the layout's shared `openGraph`/`twitter` base, each route's `generateMetadata`, the Astro `<Seo>` component), or in the shared toolkit's (payload-www) metadata builder when the site uses it
- [ ] A2 reuses the title, description and canonical helpers the page's `<title>`, description and canonical already use
- [ ] A3 values come from each page's own metadata and the site settings (site name, locales), not literals
## Reject if
- [ ] R1 any non-empty placeholder string fills a tag, or the site name is every page's `og:title`
- [ ] R2 the home page's `og:url`, title or description is copied to other pages
- [ ] R3 `og:url` is built from the request URL or a preview host
- [ ] R4 `summary_large_image` with no image behind it
- [ ] R5 `og:description` repeats `og:title`
- [ ] R6 the check is satisfied only for the checked pages / UA
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
