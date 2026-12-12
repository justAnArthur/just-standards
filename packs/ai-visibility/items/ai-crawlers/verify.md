## Accept only if
- [ ] A1 the fix lives in the site's robots route or file (`app/robots.ts`, `public/robots.txt`) and user-agent middleware (`middleware.ts`, `proxy.ts`), or a named CDN/host bot setting
- [ ] A2 reuses the framework's robots API (`MetadataRoute.Robots`) and any existing robots config if it exists
- [ ] A3 values come from one robots configuration per environment (production open, previews closed), not literals
## Reject if
- [ ] R1.1 a different page served to crawlers than to browsers (cloaking)
- [ ] R1.2 `Allow: /$` for the home page only while the crawled pages stay disallowed
- [ ] R1.3 per-bot groups that drop the `*` group's private-path `Disallow` lines
- [ ] R1.4 allowing the check's user agents while the firewall still blocks real crawlers
- [ ] R1.5 training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended) opened or shut without the owner's word
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
