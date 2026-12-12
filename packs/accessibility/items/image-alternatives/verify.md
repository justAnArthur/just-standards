## Accept only if
- [ ] A1 alt text comes from the CMS or the data the image shows, through the shared image component
- [ ] A2 only images that add nothing are marked decorative
- [ ] A3 inline SVGs that mean something get a `<title>` or `aria-label`, decorative ones `aria-hidden`
## Reject if
- [ ] R1 content images or image links marked decorative (`alt=""`, `role="presentation"`, `aria-hidden`) to silence axe
- [ ] R2 placeholder, file-name or identical alt text
- [ ] R3 the check is satisfied only for the checked pages
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
