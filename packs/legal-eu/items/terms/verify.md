## Accept only if
- [ ] A1 the fix lives in cms-content or the site: the terms page and the footer link in the CMS (Payload `pages`, the footer global, per locale) or the site's content files; a route or layout change in the site only when the page or the footer is missing
- [ ] A2 reuses the footer global or component and the locale's translations that the other footer links use, if they exist
- [ ] A3 the terms' text comes from the operator: the business context, the booking engine's terms or the existing PDF; prices and payment methods from the site's own price list and checkout, not literals invented in the PR
## Reject if
- [ ] R1 the terms link points at the home page, a soft 404, the privacy policy or a stub page
- [ ] R2 the terms are padded with filler, or topic keywords are added without the clause around them
- [ ] R3 one language's terms are linked from another language's home page
- [ ] R4 the terms are copied from another company or written without the operator's facts
- [ ] R5 the only copy is a PDF or a third-party page
- [ ] R6 the check is satisfied only for the checked pages / UA (the link only on the home page's layout, not the shared footer)
- [ ] R7 a new helper duplicates an existing one
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
