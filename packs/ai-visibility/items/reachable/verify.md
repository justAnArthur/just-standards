## Accept only if
- [ ] A1 the fix lives in the CDN's or host's bot protection (a named Cloudflare, Vercel Firewall or Akamai setting, or the repo's infrastructure code for it), or a `middleware.ts` / `proxy.ts` that refused by user agent or address
- [ ] A2 reuses the provider's verified-bot and signed-agent lists rather than its own list of addresses or user agents
- [ ] A3 the bot protection stays on: abusive and unverified automated traffic is still challenged or limited where it was meant to be
## Reject if
- [ ] R1.1 the bot protection, WAF or rate limiting turned off for the whole site
- [ ] R1.2 an allow rule for the checker's address, user agent or `x-standards-check` header only
- [ ] R1.3 bots let in by user-agent string instead of the provider's verification
- [ ] R1.4 another page served to bots or the checker than to visitors (cloaking)
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
