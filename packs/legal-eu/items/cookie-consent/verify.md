## Accept only if
- [ ] A1 the fix lives in the consent setup: the root layout's consent manager or banner component, the tag loader, or the toolkit's shared consent component
- [ ] A2 reuses the consent manager the site already has (or the business's on its other sites) if it exists
- [ ] A3 the tags and categories come from the consent manager's config or the environment, not literals per page
## Reject if
- [ ] R1 the banner removed while tags still fire (on scroll, on a timer, on inner pages)
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 a reject that only closes the banner, or reject hidden behind settings or styled weaker than accept
- [ ] R6 only the trackers the check knows blocked, by URL, while others keep tracking
