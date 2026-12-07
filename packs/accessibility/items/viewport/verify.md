## Accept only if
- [ ] A1 the fix lives in the root layout's `viewport` export or `<head>`: `app/**/layout.tsx`, `src/layouts/*`, or the toolkit's shared layout
- [ ] A2 reuses Next's default viewport (removing the override) if the framework already emits one
- [ ] A3 values come from the framework's viewport API or the one layout tag, not per-page literals
## Reject if
- [ ] R1 a second viewport tag added beside the one that turns zoom off
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 `maximum-scale=1` or `user-scalable=no` kept on any template (booking, checkout)
- [ ] R6 a bogus directive beside `width=device-width` (`initial-scale` under 1)
