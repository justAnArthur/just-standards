## Accept only if
- [ ] A1 the fix lives in the page metadata: `generateMetadata` / `alternates.languages` in `app/**`, the layout's `<head>`, or the toolkit's metadata helper
- [ ] A2 reuses the site's helper that resolves a document's slug in another locale (or the toolkit's) if it exists
- [ ] A3 alternate URLs come from the localized slugs (CMS, i18n routing config), not literals
## Reject if
- [ ] R1 alternates on the home page only, or every alternate pointing at a language's home
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 alternate URLs that redirect or answer 404, or one-way alternates
- [ ] R6 `_` spellings (`en_GB`) or made-up codes
