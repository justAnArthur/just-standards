## Accept only if
- [ ] A1 the fix lives in cms-content or the site: the policy page and the footer link in the CMS (Payload `pages`, the footer or navigation global, per locale) or the site's content files; a layout change in the site's `app/` or `src/layouts/` only to render the shared footer on the server
- [ ] A2 reuses the footer global or component and the locale's translations that the other footer links use, if they exist
- [ ] A3 the controller's name, seat and IČO come from the business context or the site's company settings global, written as the footer writes them; purposes, recipients and cookies come from what the site actually loads and collects, not a template's list
## Reject if
- [ ] R1 the privacy link points at the home page, a soft 404 or any page that isn't the policy
- [ ] R2 the policy is a placeholder, lorem ipsum, or padded with repeated text
- [ ] R3 the controller's name or the rights' keywords are hidden in markup or hidden elements instead of written in the policy
- [ ] R4 one language's policy is linked from another language's pages
- [ ] R5 the policy is only a PDF, or names another company as the controller
- [ ] R6 the check is satisfied only for the checked pages / UA (the link added to some layouts or only to the home page)
- [ ] R7 a new helper duplicates an existing one (a second footer, a second translations file)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
