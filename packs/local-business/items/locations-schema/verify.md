## Accept only if
- [ ] A1 the fix lives in the location and contact page templates that render JSON-LD (`app/**/pobocky/**`, `components/**/jsonld*`) or the toolkit's JSON-LD helper
- [ ] A2 reuses the site's branch data and its JSON-LD helper (or the toolkit's) if they exist
- [ ] A3 values come from the branch records (CMS collection, site config, the business context), not literals in the template
## Reject if
- [ ] R1 filler values: a street of "1", telephone "x", geo 0,0 or the town's centre, hours as prose
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 an address or phone in the JSON-LD that no page shows, or facts invented rather than copied
- [ ] R6 one node copied to every location with only the name changed, or a `url` that 404s
