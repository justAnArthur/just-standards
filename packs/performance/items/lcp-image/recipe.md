## Done when
The check passes on the PR's preview: on a phone (390×844), the home page's Largest Contentful Paint, when it is an image, is named in the HTML as served (an `<img src>` or `srcset`, or a `<link rel="preload" as="image">` for a CSS background), and it has no `loading="lazy"`. Give it `fetchpriority="high"` too: the evidence names it when it's there.

## Make what is missing
- **Lazy-loaded hero:** drop `loading="lazy"` from the first screen's main image; keep it on images further down.
- **Added by a script** (a client-only carousel, a hero rendered after hydration, an image swapped in by JavaScript): render the first slide's `<img>` on the server.
- **CSS background:** use an `<img>` (with `object-fit`) or preload it: `<link rel="preload" as="image" href="…" fetchpriority="high">` (with `imagesrcset` for responsive images).
- **Priority:** `fetchpriority="high"` on that one image, never on more than one or two.

## Stacks
- **Next.js:** `next/image` with `priority` (Next 15 and older) or `preload` (Next 16) on the hero; it then renders a preload and no `loading="lazy"`.
- **Astro:** `<Image loading="eager" fetchpriority="high">` for the hero.
- **WordPress:** core skips lazy-loading the first content image; a theme or plugin that lazy-loads everything needs an exclusion for the hero.

## Hand off only when
The hero comes from a third-party widget (a booking engine's search box with its own image): name it in the PR.

## Owning layer
- **site:** the hero component and the page's `<head>`.
- **ui:** a shared hero or carousel component that lazy-loads or renders on the client.
- Don't change which image is shown.

## Forbidden shortcuts
- Making the hero smaller or text-only so the LCP becomes text: the item is then not applicable, and the page is not faster.
- A preload of the image while the `<img>` stays lazy.
- `fetchpriority="high"` on every image.
- Serving a different first screen to the checker's user agent.

## Don't
- Don't preload images that aren't the LCP: they compete with it.
