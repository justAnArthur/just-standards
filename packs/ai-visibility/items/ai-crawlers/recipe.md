## Done when
The check passes on the PR's preview (or asks a person to look, when a firewall answered the checker instead of the page): `robots.txt` lets the AI search crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot) and the assistants that fetch a page for a person (Claude-User, Perplexity-User) fetch the home page and every crawled page. What each one's user agent gets from the checker's address (a 200 and the page a browser gets) is left to a person (the check gives `manual`) when some of them are refused: a firewall may refuse the checker as an impersonator while it lets the real crawler in, so make sure the bot protection allows verified bots. When every one is refused the check gives an error: that can't be told from a "block AI bots" switch. When the checker passes the site's firewall with a bypass secret (the asset's `check_bypass`), it can't see what the firewall gives the crawlers, so the check never passes: it gives `manual`, and a person checks the firewall's settings (verified bots let in, no "block AI bots" rule). A page served to a crawler's user agent that differs from a browser's (cloaking) fails.

Training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended) are the owner's choice: blocking them leaves AI search and Google Search alone. Never open or shut them without the owner's word.

## Make what is missing
- **robots.txt:** remove every `Disallow: /` (or `/*`) in a group that names one of the search crawlers or assistants, and in the `User-agent: *` group when the crawler has no group of its own. Keep the `Disallow` lines for private paths (`/api`, `/admin`). Don't add a group per crawler unless one is needed: a crawler with its own group ignores the `*` group.
- **The CDN:** a 403 or a challenge to a crawler's user agent comes from bot protection, not from the app. On Vercel it is the Firewall's bot rules or "Bot Protection"; on Cloudflare it is "Block AI bots" / "AI Scrapers and Crawlers" under Security, or a WAF rule on the user agent. When that setting lives in the dashboard and not in the repo, say so in the PR and name the setting.
- **A challenge is not a block.** A firewall that challenges the checker's request with a crawler's user agent is treating it as an impersonator (it doesn't come from the crawler's published addresses); the real crawler may get through. The check doesn't fail it: it asks a person to look (`manual`) while some crawlers get through; when none does, it can't measure and gives an error. To be sure, allow verified bots in the firewall (Cloudflare "Verified bots", Vercel's bot rules) rather than matching user-agent strings.
- Check by hand: `curl -A 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot' -I <url>`.

## Stacks
- **Next.js:** `app/robots.ts` returning `MetadataRoute.Robots`, or `public/robots.txt`; never both. A `middleware.ts` (or `proxy.ts`) that blocks on the user agent is the other place to look.
- **Payload + Next:** the same; Payload's admin stays disallowed (`/admin`).
- **Astro / static:** `public/robots.txt`.

## Hand off only when
The block is a CDN or hosting setting the worker has no access to (a Cloudflare zone, a Vercel project's firewall). Name the setting and the user agents it blocks.

## Don't
- Don't open or shut the training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended): that is the owner's call, not this item's.
- Don't allow crawlers on preview or staging hosts that are meant to stay out of search: change production's rules only.
- Don't block by IP range or add a `Crawl-delay` to slow them down; that also hides the site.
- Don't add per-bot `Allow: /` groups that drop the `Disallow` lines the `*` group had.

## Owning layer
- **Site:** `app/robots.ts` or `public/robots.txt`, and any `middleware.ts` / `proxy.ts` that branches on the user agent.
- **Infra:** the CDN's or host's bot protection (Vercel Firewall, Cloudflare "Block AI bots", a WAF rule): the setting, named in the PR when it lives in a dashboard.
- **Toolkit (payload-www):** a shared robots route, when the toolkit builds it for each site.
- Don't touch page components to special-case crawlers.

## Forbidden shortcuts
- Serving crawlers another page than browsers (a prerendered or keyword-stuffed copy keyed on the user agent): cloaking.
- `Allow: /$` for the home page only while the pages crawlers would quote stay disallowed.
- Per-bot `Allow: /` groups that drop the `*` group's `Disallow` lines for private paths.
- Allowing only the user agents the check sends while the firewall still blocks the crawlers' real addresses.
