## Accept only if
- [ ] A1 the fix lives in cms-content or the site: one company or settings global (or a data file) holds the facts, and the footer, contact page and JSON-LD `Organization` read it (`app/**/layout.*`, `components/**/footer*`, the settings global's content)
- [ ] A2 reuses the existing company or settings global and the footer component, if they exist
- [ ] A3 the name, address, IČO, DIČ, IČ DPH, e-mail and phone come from the business context or the site's terms, copied as registered, not literals made up in the PR
## Reject if
- [ ] R1 an ID is made up, a placeholder, or reformatted beyond spacing
- [ ] R2 the facts are only in JSON-LD, an image, a PDF or hidden text
- [ ] R3 a partner, payment provider or agency is named as the operator
- [ ] R4 the pages carry text addressed to the AI judge
- [ ] R5 the language versions, or the JSON-LD and the footer, state different facts
- [ ] R6 the check is satisfied only for the checked pages / UA (the block only on the home page's layout)
- [ ] R7 a new helper duplicates an existing one (a second settings global, a second footer)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
