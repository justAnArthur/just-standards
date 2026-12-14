## Done when
The check passes on the PR's preview: every `<script type="application/ld+json">` on every crawled page parses as JSON, and each of its nodes (each node of an `@graph`) has `"@context": "https://schema.org"` (its own or the block's) and an `@type`. Google's Rich Results Test shows the same blocks without errors.

## Make what is missing
- **Build the block from data, never by string concatenation:** an object serialised with `JSON.stringify` can't carry a trailing comma, single quotes or an unescaped quote from a CMS field. Escape `</` in it (`.replace(/</g, '\\u003c')`) so a field can't close the script.
- **One `@context` per block:** at the top of the block, or of each node when the block is an array.
- **A type from schema.org** for every node (`Organization`, `LocalBusiness`, `Product`, `BreadcrumbList`…), the one the page is about.

## Stacks
- **Next.js:** a `<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />` in the page or layout, the data typed with `schema-dts`.
- **Payload + Next:** the JSON-LD builder reads the document and the site-settings global, in one helper every page uses.
- **Astro / static:** `<script type="application/ld+json" set:html={JSON.stringify(data)} />`.

## Hand off only when
Never.

## Owning layer
- **Site:** the JSON-LD builder or component (`components/**/JsonLd*`, `lib/**/schema*`), and the layouts that render it.
- **Toolkit (payload-www):** the shared JSON-LD builder, when the site uses it.
- **CMS content:** a hand-written JSON-LD field in the CMS, when the site has one: replace it with built data.
- Don't touch: the values themselves (that is `seo/organization`, `local-business/locations-schema`, `content/facts`).

## Forbidden shortcuts
- Deleting the broken block instead of fixing it.
- A `@type` of `Thing` or `WebPage` on every node to satisfy the type rule.
- Markup describing what the page doesn't show.
