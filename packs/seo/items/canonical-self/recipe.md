## Done when
The check passes on the PR's preview, and every crawled page (the home page, the sitemap's and those its links reach) that names a canonical names one, its own absolute URL (a variant URL with a query, `?colour=red`, may name the URL without it), on the production host, in the spelling the site serves (www or not, trailing slash or not), and keeps naming that clean URL when asked for with a query string (`?utm_source=…`). A page without a canonical, or with a relative one, is reported under "to improve", not failed: search engines don't require one, and pick a canonical themselves. Adding one to every page, built as below, is still the fix.

## Make what is missing
- One function builds the canonical from the route's path and the production origin; every page uses it.
- With locales in the path, the canonical keeps the page's own locale prefix: `/en/fleet` names `/en/fleet`, not `/fleet`.
- **A page that is a copy of another** (a filter or sort URL, a print view, an old URL kept alive) canonicalizes to the original, and so it isn't in the sitemap: take it out of the sitemap rather than give it a self-canonical. The check reads only sitemap pages, which are all meant to rank on their own.
- **Two canonicals on one page** (layout and page both render one, or a CMS block adds another): keep the one from the metadata, remove the other. Search engines ignore both when they disagree.

## Stacks
- **Next.js:** `metadataBase` set to the production origin in the root layout, and `alternates: { canonical: <the page's own path> }` in each page's `generateMetadata`. A `canonical: '/'` in the root layout is inherited by every page that doesn't set its own, and points them all at the home page.
- **Payload + Next:** the path comes from the document's slug (and locale); documents with a "canonical URL" override use it only when it is set, and those documents are left out of the sitemap.
- **Astro / static:** `new URL(Astro.url.pathname, Astro.site)` in the layout's `<head>`, with `site` set in `astro.config`.

## Hand off only when
Nothing on this item needs a person. Which host is canonical is the one that answers 200 (see `seo/canonical-host`), not a choice to ask about.

## Owning layer
- **Next.js / Astro / static:** the site's metadata: one canonical helper fed by the route's path and the production origin (`metadataBase`, `Astro.site`).
- **Payload + Next on the shared toolkit (payload-www):** when the toolkit renders the metadata, the canonical is built there for every site; the site only provides its origin. A document's "canonical URL" override is CMS content.
- Don't touch: the sitemap (except to drop a page that rightly canonicalizes elsewhere), robots.txt, or another site's origin in a shared repo.

## Forbidden shortcuts
- A canonical built from the request URL (`request.url`, `headers().get('host')` plus the path and query): every spelling then names itself.
- A canonical carrying the query string or tracking parameters.
- One canonical for every page (the home page, or the layout's `canonical: '/'` inherited).
- A second canonical tag added beside the wrong one instead of replacing it.
- Removing pages from the sitemap so their wrong canonical isn't read.

## Don't
- Canonicalize every page to the home page, or to the default language's version of a translated page.
- Use a relative URL, a preview or staging host, `http://`, or tracking parameters.
- Hide the failure by dropping pages from the sitemap that should rank.
