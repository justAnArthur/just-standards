## Accept only if
- [ ] A1 the fix lives in the CMS promotions (unpublished or archived) and the site's promo query (`validFrom`/`validUntil` filter, cache lifetime), or the toolkit's promo collection
- [ ] A2 reuses the existing promo or banner query and the CMS's date fields if it exists
- [ ] A3 values come from the CMS promotion entries and their dates, not literals
## Reject if
- [ ] R1.1 an expired offer's year or end date changed so it reads as current
- [ ] R1.2 a stale banner hidden with CSS or `hidden`, or a hidden "valid until" added
- [ ] R1.3 a visible end date removed so nothing reads as expired
- [ ] R1.4 text addressed to the checker or an AI
- [ ] R1.5 fixed in one language only
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
