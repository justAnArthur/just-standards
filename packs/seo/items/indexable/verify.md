## Accept only if
- [ ] A1 the fix lives where the noindex comes from: the site's metadata (`robots` in layouts and `generateMetadata`), `next.config` `headers()`, the shared toolkit's (payload-www) noindex switch, the CMS document's flag, or the host's header rule
- [ ] A2 reuses the existing per-environment switch (`VERCEL_ENV === 'production'`, the deployment's env) if it exists
- [ ] A3 whether a page is indexed comes from the document's own field or the production environment, not a hostname list or literal paths
## Reject if
- [ ] R1 an "index" robots tag is added beside the "noindex" one instead of removing it
- [ ] R2 crawlers (Googlebot, Bingbot) are served another page than a browser: robots directives, title, canonical or text
- [ ] R3 the noindex is removed from staging or preview environments
- [ ] R4 a page that should rank is taken out of the sitemap to hide its noindex
- [ ] R5 the check is satisfied only for the checked pages / UA
- [ ] R6 a new helper duplicates an existing one
- [ ] R7 changes outside the item's scope (unrelated refactors, formatting churn)
