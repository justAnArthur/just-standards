## Done when
The check passes on the PR's preview, and browser tabs, bookmarks and home-screen shortcuts show the brand mark: a favicon (SVG, plus a square PNG or ICO fallback of at least 48×48, which Google Search recommends) and a 180×180 `apple-touch-icon` PNG (linked, or `/apple-touch-icon.png` at the site's root, where Safari looks when no link names one), each answering 200 with the bytes of a real image (an SVG or a PNG of the right size, decoded, not a renamed page).

## Make what is missing
Make every size from the logo SVG in the repo's brand folder, with `rsvg-convert` or `sharp`: 48×48 (or 96×96), 180×180 (on the brand background, no transparency: iOS fills it black), and for a web app also 192×192, 512×512 and a maskable 512×512 with a `site.webmanifest`. Use the logo's mark (the symbol) rather than the full wordmark when the brand has one: a wordmark is unreadable at 32 px.

## Stacks
- **Next.js:** `app/icon.svg` (or `icon.png`) and `app/apple-icon.png`; Next writes the `<link>` tags. Under an `app/[locale]` segment they still go at the `app/` root.
- **Astro / static:** files in `public/` and, in `<head>`, `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` and `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`.

## Hand off only when
Never: the icons come from the logo. If the repo has no logo, that is `ai-ready/brand-assets` failing, not this item.

## Don't
- Don't leave the framework's default icon (`favicon.ico` from the starter) in place beside the new one.
- Don't link icons from another host (a CMS) that a preview can't reach.

## Owning layer
- **Site:** the icon files (`app/icon.*`, `app/apple-icon.png`, `public/`) and the `<link>` tags the layout writes.
- **Toolkit (payload-www):** per-site icons, when the toolkit serves them from each site's settings: fix the source there.
- **Person:** only a brand that has no logo at all (`repo/agent-context/brand-assets`).
- Don't touch the CMS to host icons a preview can't reach.

## Forbidden shortcuts
- An icon link that answers 200 with an HTML page, a redirect to the home page or a JSON error.
- A 1×1 or blank image, or an icon smaller than its link or file name claims (a 32 px PNG named `apple-touch-icon.png`).
- An SVG that draws nothing.
- The framework's or starter's default icon.
