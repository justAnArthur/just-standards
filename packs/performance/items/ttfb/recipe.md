## Done when
The check passes on production: the home page's first byte arrives in under 800 ms on the first request, cold (a function's cold start or a cold edge cache included), and as the median of the three warm requests after it, redirects included, and the page is as fresh as the business needs. The home page answers within 800 ms both as the CDN caches it and for a request it hasn't seen (a cache-busting query), the origin's own speed. The evidence names the CDN's cache status: a busted request the CDN still answered from its cache (`cache-busted (still HIT)`) didn't reach the origin, so it says nothing about the origin's speed.

## Make what is missing
Find where the time goes: compare the time with `curl -w '%{time_starttransfer}\n' -o /dev/null -s <url>` against a static file on the same host. Static fast and HTML slow means the server renders on every request.
- **Render less per request:** prerender the home page, or cache its data (Next 16: `'use cache'` with `cacheLife` and `cacheTag`, revalidated by the CMS webhook; Next 13–15: `revalidate` or `unstable_cache`). With Partial Prerendering only the dynamic holes wait.
- **Slow data:** cache CMS and API reads; run the database in the same region as the functions; add the indexes the query needs.
- **Redirects:** link and register the final host so visitors don't pay for a `www` or `http` hop (`seo/canonical-host`).
- **Middleware:** keep it short and free of network calls.
- **Cold starts:** a slow first request alone is a cold function or a cold edge cache: prerender the page so the CDN serves it, trim what the function imports at start, or keep the function warm where the host offers it (Vercel's Fluid compute).

## Stacks
- **Next 16 with cacheComponents:** no `export const revalidate` (see `nextjs/no-segment-config`); cache in the data function.
- **Payload + Next:** cache the query helper the page calls; Payload's own reads aren't cached.
- **Vercel:** functions' region next to the database (`regions` in `vercel.json`).

## Hand off only when
The time is spent in a backend this repo doesn't own (a booking API, a hosted CMS on a slow plan): show the timing in the PR.

## Owning layer
- **infra:** the hosting region, the CDN and its caching of HTML, the database's region.
- **site:** what the page does before its first byte: data fetching, rendering mode (static or ISR where the content allows), middleware.
- Don't remove content or data the page needs.

## Forbidden shortcuts
- Caching the home page at the CDN while the origin stays slow for every miss and every other page.
- Answering the checker's requests from a special fast path.
- Redirecting the home page to a lighter static page.

## Don't
- Don't cache pages that show per-visitor data (session, cart) for everyone.
- Don't measure from a laptop on a slow connection alone: the check runs from the engine's machine.
