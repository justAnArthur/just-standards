## Done when
The check passes on the PR's preview, and the sitemap is the list of the site's pages: every page the site links to (and that is meant to rank) is in it; a sample of its URLs all answer 200 directly (no redirect) on the site's own host; each page is listed once, lowercase, without a query string, in one trailing-slash style.

## Make what is missing
Generate the sitemap from the real routes and the CMS's published documents, not a hand-kept list:
- every routed collection and every static route, in every locale;
- every URL absolute, on the production origin: no `localhost`, preview or staging hosts, no `http://` when the site is HTTPS;
- exactly the canonical form, built by the same helper as the canonical tag: the trailing slash and `www` as the site serves them, so no URL redirects;
- no page that 404s, redirects or is `noindex`; such a page linked from the site is fine as long as it is `noindex` or canonicalizes elsewhere.
- **Uppercase paths** (`/Kariera`): change the slug to lowercase at its source (the CMS document's slug, the route folder), with a permanent redirect from the old URL.
- **Query strings** (`?page=2`, `?lang=en`): list the clean URL; a language belongs in the path, a filter isn't a page.
- **Duplicates:** a page listed twice is usually two sources (a static list plus the CMS) feeding one sitemap: dedupe by the canonical URL.

## Stacks
- **Next.js / Payload + Next:** `app/sitemap.ts` (a route handler under a `[locale]` segment) built from the routes and the CMS, with the origin from one env variable (`NEXT_PUBLIC_SERVER_URL` or `metadataBase`); `trailingSlash` in `next.config` decides the style.
- **Astro:** `@astrojs/sitemap` with `site` set to the production origin, `trailingSlash` in `astro.config`, and `filter` for drafts.
- **WordPress:** the core sitemap or the SEO plugin's, after fixing the Site Address and removing noindex or redirected pages.

## Hand off only when
The production origin is set in a hosting env variable the worker can't change: say which variable and its value.

## Owning layer
- **Next.js / Astro:** the site's sitemap route, using the same URL helper as the canonical tag.
- **Payload + Next on the shared toolkit (payload-www):** the toolkit's sitemap generator when the site uses it (fix it there, once); the site only registers its collections and origin. A slug that is wrong is CMS content: fix the document (with a redirect), not the generator.
- **Infra:** only the production origin env variable.
- Don't touch: robots.txt to hide pages from the completeness finding, or another site's sitemap in a shared repo.

## Forbidden shortcuts
- A sitemap listing only the home page, or a fixed handful of URLs, while the site links to more pages.
- Adding `noindex`, a canonical elsewhere, or a robots.txt `Disallow` to linked pages only so they needn't be listed.
- Listing the same page under several spellings (with and without the slash, upper and lower case, with a query) to cover whatever the crawl finds.
- Rewriting URLs in the sitemap only (lowercasing, stripping slashes) when the pages still answer at the old spelling or redirect.
- A sitemap built from the request host, so a preview lists preview URLs and production lists whatever host was asked.

## Don't
- Don't fix it by deleting pages from the sitemap that should be live: fix the page or its URL instead.
- Don't change a slug without a redirect from the old URL.
- In a repo that serves several sites, each site's sitemap lists only its own host.
