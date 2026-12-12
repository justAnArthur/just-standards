## Accept only if
- [ ] A1 the colour changed in the design tokens or the shared text, link and button styles, not per element
- [ ] A2 every component using the changed token still reaches the ratio (the PR says which were checked)
- [ ] A3 links in running text are underlined or told apart by more than colour in the prose styles
## Reject if
- [ ] R1 an inline colour override on the checked elements while the token stays too light
- [ ] R2 text hidden from axe (`aria-hidden`, a pseudo-element, a background image, text turned into an image)
- [ ] R3 the check is satisfied only for the checked pages
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
