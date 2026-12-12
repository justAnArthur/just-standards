## Accept only if
- [ ] A1 the fix lives in the site's not-found route (`app/**/not-found.*`, `app/global-not-found.*`, `src/pages/404.*`, `404.html`), catch-all routes calling `notFound()`, the toolkit's (payload-www) CMS-backed not-found, or the host's rewrite rules
- [ ] A2 unknown paths at every depth answer 404, and the paths that exist still answer 200
- [ ] A3 the route list in a rewrite comes from the app's routes, not a hand-kept copy that drifts
## Reject if
- [ ] R1.1 unknown paths redirected to the home page or answered 200
- [ ] R1.2 a 404 only for the check's random path pattern or only at the top level
- [ ] R1.3 a CMS "not found" document served with status 200
- [ ] R1.4 every error caught and answered as 404, hiding real crashes
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
