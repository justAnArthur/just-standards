## Done when
The check passes on the PR's preview, and a link to any page of the site, shared on LinkedIn, X, Slack or iMessage, shows a full-width picture made for that page (or that kind of page): every crawled page has an absolute `og:image` (and its `twitter:image`, if it sets one) that answers 200 with a real PNG, JPEG, WebP or GIF by its bytes, 1200×630 or larger at that 1.91:1 shape (within 5%), up to 5 MB, and not a blank of one colour; and pages of different kinds (the home page, posts, products) don't share one picture. One card for every page of a small brochure site passes, reported as such.

## Make what is missing
Make 1200×630 cards from the repo's brand assets and each page's own content: the logo, the page's headline, a photo from the page, in the design system's colors and fonts, with the text inside the central 1000×500 so no platform crops it.
- **A template per kind of page:** the home page, a collection's documents (a car: its photo and model; a post: its cover and headline), a generic page (its title on the brand background). Generated at build or request time, not drawn by hand per page.
- **Next.js:** `app/opengraph-image.tsx` (and one per route segment, `app/fleet/[slug]/opengraph-image.tsx`) with `ImageResponse` from `next/og`, reading the logo, fonts and the document's photo; Next sets `og:image`, its width and height.
- **Any stack:** render an HTML card at 1200×630 per page and screenshot it with Playwright (`page.setViewportSize({ width: 1200, height: 630 })`), at build time into `public/og/<path>.png`; a JPEG at quality 85 when a photo makes the PNG large.

## Stacks
- **Next.js:** `metadata.openGraph.images = [{ url, width: 1200, height: 630, alt }]` per route, or the `opengraph-image` file convention; `metadataBase` makes the URL absolute.
- **Payload + Next:** an image size `og` (1200×630, `crop: 'center'`) in the media collection's `imageSizes`, so `generateMetadata` uses the document's `image.sizes.og.url`; a default card on the SEO global for pages without an image.
- **Astro / static:** the files in `public/og/` and the `<meta>` tags in the layout, from the page's frontmatter.

## Hand off only when
Never: the cards are made from the repo's brand assets and the pages' content. If the repo has no brand assets, that is `ai-ready/brand-assets` failing, not this item.

## Owning layer
- **Next.js / Astro:** the site's `opengraph-image` routes or build script, and the metadata that points at them.
- **Payload + Next on the shared toolkit (payload-www):** the media collection's `og` image size and the metadata builder that picks it, fixed once for every site; each document's image is CMS content.
- **Person:** only for a card design the brand must approve (`fix: propose`): the proposal shows the template rendered for three pages.
- Don't touch: other sites' cards in a shared repo, or the brand assets themselves.

## Forbidden shortcuts
- The same image on every post or product, under URLs that differ only by a query (`og.png?p=2`): the bytes are compared.
- A blank, one-colour or placeholder 1200×630 image, or the logo alone on a background.
- A small image upscaled or padded to 1200×630, or a file renamed `.png` that is another format (an SVG, an HTML error page).
- An image URL that answers only for the checker, or only on the sampled pages.
- `og:image:width`/`height` tags claiming 1200×630 for an image of another size.

## Don't
- Don't use SVG or AVIF: most platforms don't show them.
- Don't point the tags at a file you didn't commit or generate: the check fetches every image.
- Don't build the URL from the request host: previews would then point at themselves.
