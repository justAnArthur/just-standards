## Done when
The check passes on the PR's preview, and every page that exists in several languages links each version, itself included, with hreflang alternates (`<link rel="alternate" hreflang>` in the HTML, a `Link` header, or `<xhtml:link>` in the sitemap: Google reads the three alike): valid codes, fully-qualified URLs, every target answering 200 and linking back. A site in more than one language that carries none fails; a single-language site is not applicable.
Google recommends an `x-default` (a fallback for unmatched languages) and doesn't read `<html lang>`: a missing `x-default`, or an alternate whose `<html lang>` says another language, is reported under "to improve". Add the `x-default` while you are there.

## Make what is missing
- **One map per page, used in both directions:** for each document, its URL in every locale where a translation exists. Every version renders the whole map plus `x-default` (the default locale's version, or a language picker page), so A→B always comes with B→A.
- **Translated slugs:** the English URL of `/vozovy-park` is whatever the CMS calls it in English, not `/en/vozovy-park`. Read the slugs of all locales from the CMS or the route table.
- **No translation:** leave that language out of the map. Don't point it at the other language's home page.
- **Codes:** ISO 639-1 language, optionally an ISO 3166 region, with a hyphen: `sk`, `en`, `en-GB`, `de-AT`. Each page's own code matches its `<html lang>`.

## Stacks
- **Next.js:** `alternates.languages` in `generateMetadata`, from the map: `{ sk: '/vozovy-park', en: '/en/fleet', 'x-default': '/vozovy-park' }`, with `metadataBase` set so they come out absolute. Next renders `hrefLang`, which is the same attribute.
- **Payload + Next:** with localization on, fetch the document with `locale: 'all'` (or the slug field per locale) to build the map; skip locales where the document isn't published.
- **Astro:** a helper in the layout from `getRelativeLocaleUrl` per locale, or `i18n` in `@astrojs/sitemap` for the sitemap's alternates.

## Hand off only when
Nothing on this item needs a person: which translations exist is in the CMS or the routes.

## Owning layer
- **site:** the Metadata API's `alternates.languages` (or the layout's `<link rel="alternate">`) built from the route's locale and its counterparts, and `x-default`.
- **toolkit (payload-www):** the shared metadata helper that builds alternates from Payload's localized slugs; fix it there.
- **cms-content:** a missing translation: add the page in the CMS; don't point its alternate at the other language's home.
- Don't touch the sitemap, redirects or the switcher for this item.

## Forbidden shortcuts
- Alternates on the home page only, while inner pages carry none.
- Every alternate pointing at each language's home instead of the page's own counterpart.
- An alternate URL that redirects (`/en/` → `/en`) or answers 404.
- One-way alternates (the English page lists Slovak, the Slovak page doesn't list English back).
- `x-default` listed without the page itself, or `en_GB` spellings.

## Don't
- Hard-code the alternates in the layout (every page then points at the other language's home page, and nothing is reciprocal).
- Use `en_GB`, `en-UK`, or a country code as a language (`cz` for Czech is `cs`).
- Link alternates that redirect, 404 or are `noindex`.
