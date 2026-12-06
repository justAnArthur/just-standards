## Accept only if
- [ ] A1 the fix lives in the site's metadata (the root layout's `title.template`, each route's `generateMetadata`, the Astro layout's prop), or in the shared toolkit's (payload-www) metadata builder when the site uses it; a document's own SEO title is CMS content
- [ ] A2 reuses the existing title template and metadata helper if they exist
- [ ] A3 titles come from each page's own content (its document's fields, its heading) and the brand from the site's settings, not literals
## Reject if
- [ ] R1 a page's title is the site name alone
- [ ] R2 titles are made unique with numbers, paths, IDs or "page 2"
- [ ] R3 placeholder titles ("Untitled", "Home page", lorem ipsum)
- [ ] R4 titles served differently to crawlers, or only in an inline SVG's `<title>`
- [ ] R5 `og:site_name` is changed or removed so the title no longer equals it
- [ ] R6 the check is satisfied only for the checked pages / UA
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
