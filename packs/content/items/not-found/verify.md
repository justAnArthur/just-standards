## Accept only if
- [ ] A1 the fix lives in the site's not-found route (`app/**/not-found.*`, `app/global-not-found.*`, `src/pages/404.*`, `404.html`) and catch-all routes calling `notFound()`; or the toolkit's (payload-www) CMS-backed not-found
- [ ] A2 reuses the site's layout, header and footer components and its dictionary or CMS copy if it exists
- [ ] A3 values come from the site's dictionary or CMS document for the 404 copy, in every locale, not literals
## Reject if
- [ ] R1.1 a bare link home, or a body filled in only by JavaScript
- [ ] R1.2 a link home hidden from visitors
- [ ] R1.3 unknown paths redirected to the home page or answered 200
- [ ] R1.4 a 404 only for the check's random path pattern or only at the top level
- [ ] R1.5 a CMS "not found" document served with status 200
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
