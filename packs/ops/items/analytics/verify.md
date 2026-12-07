## Accept only if
- [ ] A1 the fix lives in the root layout or the shared analytics component: `app/layout.tsx`, `src/layouts/*`, the toolkit's analytics component, and the consent manager's config
- [ ] A2 reuses the tool and instance the business already runs (its Umami, its GTM container) and the existing consent manager if they exist
- [ ] A3 the site or measurement ID comes from an environment variable listed in `.env.example`, not a literal
## Reject if
- [ ] R1 an ID in a comment, a script that never runs, or a placeholder ID (`G-XXXXXXX`, `GTM-XXXX`)
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 a tag that needs consent fires before the visitor accepts
- [ ] R6 a hand-made collect request instead of the tool's loader, or a second tool beside the existing one
