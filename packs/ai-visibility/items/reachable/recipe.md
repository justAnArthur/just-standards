## Done when
The check passes on production: the home page loads (a 2xx, after redirects) for the checker's browser and for a plain request from its address, with no bot challenge, and the site's bot protection is still on: rate limits on public pages, challenges or blocks on login, checkout, account pages, APIs and forms. Letting verified bots through while every other automated reader is still challenged doesn't meet it: most AI agents browsing for a person aren't verified.

## Make what is missing
The refusal comes from the CDN's or host's bot protection, or from the app's own middleware. Move it off the public pages, onto the paths it protects, and keep it there. Evidence that reads "the home page answers <status>" (400, 402, 404, 410, 451) is no refusal but an error of the site's own, or a removed or suspended page: fix what serves the home page (the app, its host or its account), not the bot protection.

- **Find what refused.** The evidence names the firewall when its answer carried its own header (`cf-mitigated`, `x-vercel-mitigated`, DataDome's challenge id, Sucuri's block); "served through …" means only the CDN in front, and the refusal may be the app's. Read the firewall's event log for the checker's request (a 403 or a challenge on `/`) to see which rule or product fired.
- **Cloudflare:** Bot Fight Mode challenges traffic that matches known bots across the whole zone, and WAF custom rules can't skip it (Cloudflare's Bot Fight Mode docs, Limitations): turn it off on a zone whose public pages must stay readable, and protect with rate limiting rules and WAF custom rules scoped to the sensitive paths instead. A custom rule or security level that challenges every request, or *I'm Under Attack* left on, does the same: scope the rule to `/login`, `/checkout`, `/account`, `/api` and form endpoints, and switch under-attack mode off once the attack is over.
- **Vercel:** Attack Challenge Mode challenges every visitor and lets only known bots through (Vercel's docs): turn it off once the attack is over. A custom rule that challenges or denies by country, by network (cloud providers) or on every path: scope it to the sensitive paths and use a rate limit rule for the rest.
- **Another bot manager (DataDome, Akamai, Imperva, a WAF at the origin):** set its policy for public pages to monitor or rate limit rather than block or challenge, and keep blocking on the sensitive paths.
- **The app:** a `middleware.ts` / `proxy.ts` that answers 403 to unknown user agents or cloud addresses: drop the rule for public pages.
- **Rate limits:** limit per client and per expensive route, high enough that one reader loading a page and its assets isn't refused.
- Check by hand from a cloud machine (a CI runner, a cloud shell), not from home: `curl -sI https://<site>/`, and the page in a headless browser. A 200 from home and a 403 from the cloud is this finding.

## Hand off only when
The setting is in a dashboard the worker can't reach (a Cloudflare zone, a Vercel project's Firewall, a bot manager's console). Name the product, the rule or setting, and what to set it to, from the evidence and the firewall's log.

## Owning layer
- **Infra:** the CDN's or host's bot protection, WAF and rate limiting rules, in the dashboard or in the repo's infrastructure code when it keeps them (Terraform, `vercel.json`).
- **Site:** only a `middleware.ts` / `proxy.ts` that refuses requests by user agent or address itself.
- Don't touch pages or components.

## Forbidden shortcuts
- Turning bot protection, the WAF or rate limiting off for the whole site, sensitive paths included.
- Letting through only the checker's address, user agent or bypass header (`x-standards-check`) while other automated readers are still refused.
- Allowing only verified bots, or a list of AI user-agent strings, while unverified agents are still challenged on public pages.
- Serving the checker or bots a stripped page instead of the site (cloaking).

## Don't
- Don't open the training crawlers (GPTBot, ClaudeBot, Google-Extended) as part of this: that's the owner's choice in robots.txt, and `ai-visibility/ai-crawlers` reports it.
- Don't leave attack or under-attack modes on after the attack: they challenge every agent.
