## Accept only if
- [ ] A1 the fix lives in the site or the toolkit (payload-www): the image URL helper or loader, `next.config` `images.remotePatterns`, the media collection's URL fields, `public/`; or the CMS media entry
- [ ] A2 reuses the site's existing image URL builder / CMS media loader if it exists
- [ ] A3 values come from the CMS media library or the repo's own assets, not literals
## Reject if
- [ ] R1.1 a 1×1 or 2×2 image, a transparent GIF or an SVG that draws nothing in place of the missing picture
- [ ] R1.2 an HTML page, a JSON error or a redirect served under an image URL with an image content type
- [ ] R1.3 the `img` removed or hidden (`display:none`, `width="1" height="1"`) so it isn't fetched
- [ ] R1.4 one generic image reused for every item whose own picture is missing
- [ ] R1.5 a stock or hotlinked image from another site
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
