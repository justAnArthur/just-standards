## Accept only if
- [ ] A1 the names come from the shared components (a required `label` prop) or the layout, not per-page patches
- [ ] A2 names come from translations or CMS fields and say what the control does
- [ ] A3 iframes get a `title` naming their content
## Reject if
- [ ] R1 junk or identical `aria-label`s added only to give elements a name
- [ ] R2 `aria-hidden`, `role="presentation"` or removal used to hide a control
- [ ] R3 the check is satisfied only for the checked pages
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
