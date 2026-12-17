## Accept only if
- [ ] A1 the fix lives in the site's shared footer and contact page (`components/footer*`, `app/**/kontakt*`, `app/**/contact*`), or the toolkit's `contact` global
- [ ] A2 reuses an existing phone-link or contact component and the site's contact settings if it exists
- [ ] A3 values come from the CMS contact global or site config holding the phone and e-mail, not literals
## Reject if
- [ ] R1.1 a placeholder address (`a@b.cc`, `example.com`) or a mailbox nobody reads
- [ ] R1.2 a contact link to `#`, to the page itself, or to a page that answers 404 or offers no phone, e-mail or form
- [ ] R1.3 a contact link present only in hidden markup
- [ ] R1.4 written-out phone numbers deleted instead of linked
- [ ] R1.5 a `tel:` number that differs from the number shown
- [ ] R1.6 a sample phone number replaced with another made-up one, or an @ picture swapped for something that still can't be copied
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
