## Accept only if
- [ ] A1 the fix lives in the CMS content that holds the text, or the site component / translation call that renders a missing value
- [ ] A2 reuses the existing translation and formatting helpers (price, date) and CMS field guards if it exists
- [ ] A3 values come from the CMS entries and translation files, not literals
## Reject if
- [ ] R1.1 the check's words filtered out of rendered text instead of the source fixed
- [ ] R1.2 a section hidden with CSS or `hidden` while it stays in the HTML
- [ ] R1.3 filler replaced with other filler ("Text", "Sample", "Your text here", "John Doe") or a placeholder image service
- [ ] R1.4 `undefined` swapped for an empty string where a real value belongs
- [ ] R1.5 content removed until a page is empty
- [ ] R1.6 WordPress's sample post, page or tagline hidden by the theme while it stays published or in the title
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
