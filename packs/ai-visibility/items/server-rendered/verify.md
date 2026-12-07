## Accept only if
- [ ] A1 the fix lives in the site's page and layout components (`app/**/page.*`, `app/**/layout.*`, server data fetching), or the toolkit's (payload-www) CMS page renderer
- [ ] A2 reuses the existing server-side data fetchers and CMS query helpers if it exists
- [ ] A3 values come from the CMS or content files the page already renders, not literals
## Reject if
- [ ] R1.1 filler or keyword text in the shell to reach the word count
- [ ] R1.2 one static paragraph in the layout, the same on every page
- [ ] R1.3 a prerendered copy served to crawlers only (user-agent sniffing)
- [ ] R1.4 text in `<noscript>` or a hidden element
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
