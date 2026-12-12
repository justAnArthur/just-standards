## Done when
The check passes on the PR's preview, and every crawled page's share card names that page: `og:title` (3 or more letters, at most 95 characters, the page's own and no other page's; the site name only on the home page), `og:url` (absolute, the page's own URL, which is what its canonical names), `og:type` (`website` for the home page, `article` for posts; a namespaced type such as `product.item` is fine) and an image (`og:image` or `twitter:image`): the protocol's four required properties. `og:description` (optional in the protocol: a platform then takes the page's description; reported when missing or a copy of the title), `og:site_name`, `og:locale` in Open Graph's `language_TERRITORY` form (`sk_SK`, `en_GB`) and `twitter:card` = `summary_large_image` are reported under "to improve" when missing: add them too.

## Make what is missing
Everything comes from what each page already has: the title and description from the page's metadata (see `seo/titles` and `seo/descriptions`), the URL from the canonical helper, the site name from the brand, the locale from the page's `lang` and the business context's country. Set the shared tags once in the layout and the per-page ones (title, description, URL, type) from each route, from the same values as its `<title>` and description.

## Stacks
- **Next.js:** `metadata.openGraph = { siteName, locale, alternateLocale, type: 'website' }` and `metadata.twitter = { card: 'summary_large_image' }` in the root layout, with `metadataBase`; each route's `generateMetadata` returns `openGraph: { ...shared, title, description, url: <its path> }`. A page's `openGraph` replaces the layout's whole object: spread a shared base, or `siteName`, `locale` and `type` disappear.
- **Payload + Next:** the site name and locales from the site-settings global and the Payload localization config, in `generateMetadata`; the page's own SEO fields for title and description.
- **Astro:** the tags in the shared `<Seo>` component, with `og:url` from `new URL(Astro.url.pathname, Astro.site)`.

## Hand off only when
Never: every value is on the site already.

## Owning layer
- **Next.js / Astro:** the site's metadata: the layout's shared Open Graph base and each route's per-page part.
- **Payload + Next on the shared toolkit (payload-www):** the toolkit's metadata builder (SEO plugin `generateTitle`/`generateURL`, the Open Graph base) for every site at once; the site name and locales are CMS content in the settings global.
- Don't touch: the `<title>` and description themselves (that's `seo/titles` and `seo/descriptions`), other sites' brand values in a shared repo.

## Forbidden shortcuts
- Any non-empty string to fill a tag (`og:title="x"`), or the site name as every page's `og:title`.
- The home page's `og:url`, title or description on every page.
- `og:url` built from the request URL (with its query), or from a preview host.
- `summary_large_image` with no `og:image` or `twitter:image` behind it.
- `og:description` that repeats `og:title`.

## Don't
- Don't write `og:locale` as `sk` or `sk-SK`: Open Graph expects `sk_SK`.
- Don't use `property="twitter:card"`: X reads `name=`.
