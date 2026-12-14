## Accept only if
- [ ] A1 the fix lives in cms-content or the site: the imprint page and the footer link in the CMS (a pages entry, the footer global, per locale) or the site's content files; a route or layout change only when the page or the footer is missing
- [ ] A2 reuses the site's settings or business facts that already fill the footer or the JSON-LD `Organization`, if they exist
- [ ] A3 every fact (name, legal form, address, e-mail, representative, register court and number, VAT ID) comes from the business context or the operator's documents, not literals invented in the PR
## Reject if
- [ ] R1 the "Impressum" link points at the home page, the contact form, a soft 404 or a page without the operator's facts
- [ ] R2 a register number, VAT ID or representative is invented or copied from another company
- [ ] R3 the facts are only in an image, a PDF or the JSON-LD
- [ ] R4 the check is satisfied only for the checked pages / UA (the link on some layouts only, or hidden from visitors)
- [ ] R5 a new helper duplicates an existing one
- [ ] R6 changes outside the item's scope (unrelated refactors, formatting churn)
