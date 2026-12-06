## Accept only if
- [ ] A1 the fix lives in the design system or shared components (`components/ui/**`, tokens) or the page templates, not per-element overrides
- [ ] A2 reuses the design system's accessible components and tokens (Button with a `label`, the focus and colour tokens) if they exist
- [ ] A3 names and alt text come from translations or CMS fields, not literals in one locale
## Reject if
- [ ] R1 `aria-hidden`, `role="presentation"` or removal used to hide a violating element
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 junk or identical `aria-label`s added only to give elements a name
- [ ] R6 contrast fixed inline on one element while the token stays too light
