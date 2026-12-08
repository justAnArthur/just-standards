## Done when
The check passes on the PR's preview: on an inner page, the language switcher's link to another language goes to the same page in that language (the page's hreflang alternate), not to that language's home. Pages that exist in one language only may link home. The switcher's links are in the HTML as served. A site with one host per language links across hosts: the link goes to the counterpart on the other language's host, as the page's hreflang alternate for that language names it. Links to each language's home may stay beside it as a fallback before the switcher hydrates, as long as each language has a link to the page's counterpart.

## Make what is missing
Build the switcher's links from the same source as the page's hreflang alternates: the current route and its translated slugs (from the CMS or the routing config), so the two can't disagree.

## Stacks
- **Next.js:** next-intl's `Link` with `href={pathname}` and `locale={other}` keeps the path when slugs are shared; with translated slugs, use `pathnames` in `defineRouting`, or pass the alternates that `generateMetadata` computes down to the switcher. Render the switcher's links on the server, as real `<a href>`, so crawlers follow them.
- **Payload + Next:** read the document's slug in each locale (`locale: 'all'`) and link each one.
- **Astro:** `getRelativeLocaleUrl(locale, Astro.url.pathname)` or the content collection's translations.

## Hand off only when
Never.

## Owning layer
- **site:** the language switcher component: it links the current page's counterpart (from the route's localized slugs or hreflang alternates), rendered on the server.
- **toolkit (payload-www):** the shared switcher and the helper that resolves a document's slug in another locale.
- Don't touch the hreflang tags or the routes for this item.

## Forbidden shortcuts
- A switcher rendered only by client JavaScript, so served pages have no links across.
- Every switcher link pointing at the other language's home.
- A switcher on the home page only.
- Links that append `?lang=en` to the same URL without a real translated page.

## Don't
- Don't link to the other language's home "for now" when the page has a counterpart.
- Don't make the switcher a `<button>` that only JavaScript understands.
