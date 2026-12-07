## Accept only if
- [ ] A1 the fix lives in infra (the host's domain settings, the proxy or CDN redirect rules, the DNS zone file if the repo manages it), or, where the host can't redirect, a host-conditioned entry in `next.config` `redirects()` or middleware
- [ ] A2 reuses the host's own redirect feature (Vercel domain redirect, Cloudflare rule, Traefik/nginx redirect) if it exists, rather than application code
- [ ] A3 the canonical host comes from what the site already uses (canonical tags, sitemap, `metadataBase`, the business context), not a new choice
## Reject if
- [ ] R1 the other host sends every path to the home page instead of the same path and query
- [ ] R2 a redirect is temporary (302, 307) or takes more hops than allowed
- [ ] R3 both hosts answer 200, with a canonical tag in place of a redirect
- [ ] R4 a redirect without a host condition in code shared by several sites
- [ ] R5 the check is satisfied only for the checked pages / UA
- [ ] R6 a new helper duplicates an existing one
- [ ] R7 changes outside the item's scope (unrelated refactors, formatting churn)
