## Accept only if
- [ ] A1 the fix lives in the site's card generation (`app/**/opengraph-image.tsx`, a build script writing `public/og/`) and the metadata that points at it, or in the shared toolkit's (payload-www) media `og` image size and metadata builder when the site uses it
- [ ] A2 reuses `ImageResponse` / the framework's image convention, the media collection's image sizes and the repo's brand assets (logo, fonts, colors) if they exist
- [ ] A3 each card's text and photo come from the page's own content (document title, cover image) and the brand from the design system, not literals
## Reject if
- [ ] R1 a blank, one-colour or placeholder image
- [ ] R2 a file whose bytes are another format than its name
- [ ] R3 an image that answers only for the checker or only on the sampled pages
- [ ] R4 the check is satisfied only for the checked pages / UA
- [ ] R5 a new helper duplicates an existing one
- [ ] R6 changes outside the item's scope (unrelated refactors, formatting churn)
