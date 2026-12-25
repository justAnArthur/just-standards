## Accept only if
- [ ] A1 the fix lives in the CDN's or host's bot protection, WAF or rate limiting (a named Cloudflare, Vercel Firewall or bot-manager setting, or the repo's infrastructure code for it), or a `middleware.ts` / `proxy.ts` that refused by user agent or address; for a home page that answered an error to everyone, in what serves that page
- [ ] A2 public pages answer unverified automated readers (no blanket challenge or block), and the protection moves to rate limits and to rules on the sensitive paths (login, checkout, account, APIs, forms)
- [ ] A3 the bot protection stays on: the sensitive paths are still challenged or limited as before
## Reject if
- [ ] R1.1 bot protection, the WAF or rate limiting turned off for the whole site, sensitive paths included
- [ ] R1.2 an allow rule for the checker's address, user agent or `x-standards-check` header only
- [ ] R1.3 only verified bots or a list of AI user-agent strings let in, unverified agents still challenged on public pages
- [ ] R1.4 another page served to bots or the checker than to visitors (cloaking)
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
