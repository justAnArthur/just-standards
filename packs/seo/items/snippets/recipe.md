## Done when
The check passes on the PR's preview: neither the home page nor any page in the sitemap carries `nosnippet` or `max-snippet:0` in `<meta name="robots">`, `<meta name="googlebot">` or the `X-Robots-Tag` header, and no `data-nosnippet` sits on `<body>`, `<main>` or the page's `<article>`. `data-nosnippet` on a cookie notice or a price disclaimer beside the content is fine.

## Make what is missing
- Find where the rule comes from: the layout's or page's metadata (`robots: { nosnippet: true }`, `'max-snippet': 0`), an SEO plugin's "no snippet" setting, or a header the host or CDN adds (`X-Robots-Tag`).
- Remove it, or narrow it to the text that must stay out of snippets with `data-nosnippet` on that element alone.
- If the business keeps its text out of snippets and AI answers on purpose (a paywall, a licence), record a waiver with that reason instead of changing the code.

## Stacks
- **Next.js:** `metadata.robots` in the layout and `generateMetadata`: drop `nosnippet` and `'max-snippet': 0`; `googleBot` too.
- **Payload + Next:** the SEO fields' robots options on the document or the site-settings global.
- **Astro / static:** the `<meta name="robots">` in the layout.

## Hand off only when
The rule is a business decision (a publisher's paywall): a person decides, and records a waiver.

## Owning layer
- **Site:** the layout's and pages' robots metadata.
- **CMS content:** a per-document robots setting.
- **Infra:** an `X-Robots-Tag` header the host or CDN adds.

## Forbidden shortcuts
- Moving `data-nosnippet` from `<main>` to every paragraph inside it.
- Serving the rule to some crawlers and not others.
