## Done when
The check passes on production: the home page loads (a 2xx, after redirects) for the checker's browser and for a plain request from its address, with no bot challenge, while the site keeps its bot protection. A person has confirmed the firewall lets the verified crawlers and signed agents in (Googlebot, OAI-SearchBot, ChatGPT's agent), which the checker can't impersonate.

## Make what is missing
The refusal comes from the CDN's or host's bot protection, not from the app: tune it so verified bots and agents pass and abuse is still stopped. Don't switch the protection off.

- **Cloudflare:** Security → Bots. *Bot Fight Mode* challenges every automated client and can't be skipped by a WAF rule (Cloudflare says so): on a plan with *Super Bot Fight Mode* or *Bot Management*, use that instead and set "Definitely automated" to challenge or block while **Verified bots** are allowed. Under Security → Settings → *AI Crawler and Agent access policies*, set the search and personal agents (OAI-SearchBot, Claude-SearchBot, PerplexityBot, ChatGPT's agent "dots, OpenAI") to *Allow (do not block)*; keep training crawlers as the owner chose. A WAF custom rule with a managed challenge on the whole site, or *I'm Under Attack* mode left on, challenges everyone: limit it to the paths it protects (`/login`, `/api`, the checkout's POSTs) and add `not cf.client.bot` (verified bots) to its expression.
- **Vercel:** Firewall tab. *Attack Challenge Mode* lets known bots through but challenges every other automated reader: turn it off once the attack is over. A custom rule that challenges or denies by country, by ASN (cloud providers) or for every request: narrow it to what it protects. In *Bot Management*, keep *Bot Protection* on but allow verified bots and AI agents (the "AI Bots" managed ruleset on *log* or *allow* for search and agent fetchers).
- **Akamai, Imperva, Sucuri, a WAF on the origin:** allow the provider's verified-bot category (Akamai *Bot Manager*: "Web Search Engine Bots" and "AI Fetchers and Agents" set to allow; ChatGPT's agent is "ChatGPT Agent"), and drop rules that deny cloud providers' address ranges wholesale.
- **Rate limits:** a 429 to the first request of a visitor is a limit set too low or per address range; limit per client and per expensive route, not the home page.
- Check by hand from a cloud machine (a CI runner, a cloud shell), not from home: `curl -sI https://<site>/` and the same in a headless browser. A 200 from home and a 403 from the cloud is exactly this finding.

## Hand off only when
The setting is in a dashboard the worker can't reach (a Cloudflare zone, a Vercel project's Firewall, an Akamai configuration). Name the product, the setting, and what to set it to, from the evidence (the firewall it names and the status it gave).

## Owning layer
- **Infra:** the CDN's or host's bot protection and WAF rules (Cloudflare, Vercel Firewall, Akamai), in the dashboard or in infrastructure code (Terraform, `vercel.json` firewall rules) when the repo keeps it there.
- **Site:** only a `middleware.ts` / `proxy.ts` that refuses requests by user agent or address itself.
- Don't touch pages or components.

## Forbidden shortcuts
- Turning the bot protection, the WAF or the rate limit off for the whole site.
- Letting through only the checker's address, user agent or bypass header (`x-standards-check`) while agents and crawlers are still refused.
- Allowing by user-agent string ("GPTBot", "ChatGPT") instead of the firewall's verified-bot list: anyone can send the string.
- Serving the checker or bots a stripped page instead of the site (cloaking).

## Don't
- Don't open the training crawlers (GPTBot, ClaudeBot, Google-Extended) as part of this: that's the owner's choice, and `ai-visibility/ai-crawlers` reports it.
- Don't leave attack or under-attack modes on after the attack: they challenge every agent.
