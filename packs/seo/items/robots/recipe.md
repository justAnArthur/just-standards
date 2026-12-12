## Done when
The check passes on the PR's preview, and search crawlers may crawl every public page and find them all from a sitemap: `/robots.txt` answers 200 as text (no robots.txt at all, a 404, lets every crawler in and passes; one that answers 5xx shuts every crawler out and fails), the group each of `*`, Googlebot and Bingbot obeys (its own group if it has one, else `*`) allows the home page, a `Sitemap:` line names the sitemap, as an absolute URL that answers 200 with a `<urlset>` or `<sitemapindex>` listing URLs (reported when missing or broken, not failed: no crawler is shut out by it), and no URL that sitemap lists is disallowed for any of them.

## Make what is missing
Generate the sitemap from the real routes and the CMS's published documents, never a hand-kept list. Robots rules: allow `/`, disallow only what is private (`/admin`, `/api`, account pages), and keep every disallowed path out of the sitemap. A crawler with a group of its own ignores `*`: whatever `*` allows, repeat in that group, or drop the group.

## Stacks
- **Next.js:** `app/robots.ts` returning `{ rules: { userAgent: '*', allow: '/' }, sitemap: '<origin>/sitemap.xml' }` and `app/sitemap.ts` listing the routes, with `lastModified`. Under an `app/[locale]` segment, both are route handlers (`app/robots.txt/route.ts`, `app/sitemap.xml/route.ts`), outside the catch-all.
- **Payload + Next:** `app/sitemap.ts` reads the published documents of each routed collection (`_status: published`), with `updatedAt` as `lastModified`.
- **Astro:** `@astrojs/sitemap` (needs `site` in the config) and `public/robots.txt` with `Sitemap: <origin>/sitemap-index.xml`.
- **Static:** write both files by hand.

## Hand off only when
Never.

## Owning layer
- **Next.js / Astro / static:** the site: `app/robots.ts` or `public/robots.txt`, and the sitemap route next to it.
- **Payload + Next on the shared toolkit (payload-www):** when the toolkit generates robots.txt and the sitemap, the fix is in the toolkit's generator (one fix for every site), not a per-site override; the site only passes its origin and private paths.
- **Infra:** only when the host or CDN rewrites `/robots.txt` (a staging flag at the edge): fix the setting, not the code.
- Don't touch: the CMS content, or another site's robots rules in a shared repo.

## Forbidden shortcuts
- A `Sitemap:` line naming a URL that doesn't answer, answers an HTML page, or lists nothing.
- `Allow: /` for `*` while a later group (`User-agent: Googlebot`) still says `Disallow: /`.
- A robots.txt served by the app's catch-all route (an HTML page with "Sitemap:" in its text).
- Deleting the `Disallow` rules for private paths, or dropping pages from the sitemap, only to stop the "disallowed" finding; the fix is that the sitemap lists public pages and robots.txt disallows private ones.
- A robots.txt that differs by user agent or host, so the checker gets a clean one.

## Don't
- Don't block AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended): a site is built for search and for AI alike.
- Don't serve a staging robots.txt (`Disallow: /`) in production: if the repo switches on an env variable, make production the default.
- Don't build the sitemap's origin from the request host: a preview would list preview URLs.
