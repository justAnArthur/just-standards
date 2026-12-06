## Accept only if
- [ ] A1 the fix lives where the link is written: a component or the route table in the site, the CMS documents (a migration for many, every locale), `next.config` `redirects()` or the host's redirect file for a moved page
- [ ] A2 reuses the site's link helpers (`next/link` with paths from the route table, the CMS link field, the redirects plugin) if they exist
- [ ] A3 link targets come from the route table and the CMS documents, not hard-coded URL strings
## Reject if
- [ ] R1 a catch-all route or rewrite answers 200 for unknown paths, so broken links look alive
- [ ] R2 unknown URLs redirect to the home page
- [ ] R3 broken links are hidden with `rel="nofollow"`, CSS, or turned into non-links
- [ ] R4 content is deleted to get rid of a link that has a working replacement
- [ ] R5 the check is satisfied only for the checked pages / UA
- [ ] R6 a new helper duplicates an existing one
- [ ] R7 changes outside the item's scope (unrelated refactors, formatting churn)
