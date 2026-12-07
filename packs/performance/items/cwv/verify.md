## Accept only if
- [ ] A1 the fix lives where the page gets slow: the layout and components (`app/**`, `components/**`), image and font loading, `next.config`, or the CDN config
- [ ] A2 reuses the framework's tools (`next/image` with `priority` on the LCP image, `next/font`, `next/script` strategies) if they exist
- [ ] A3 sizes and priorities come from the real content (the hero's dimensions, the CMS's image sizes), not per-page literals
## Reject if
- [ ] R1 a stripped page served to Lighthouse's or PSI's user agent
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 the LCP element replaced by a placeholder, or lazy-loaded, to game the metric
- [ ] R6 interactivity deferred past the measurement (scripts held until the first interaction) without a real fix
