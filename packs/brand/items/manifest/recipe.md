## Done when
The check passes on the PR's preview: the home page links a web app manifest (`<link rel="manifest">`) that answers JSON with `name`, `short_name`, `start_url`, `display`, `theme_color` and `background_color` as colour codes from the design tokens, and icons of 192×192 and 512×512 (plus a maskable 512) whose decoded pixels are that size; the page's `<meta name="theme-color">` is the same colour as `theme_color` (a dark variant may differ); adding the site to a phone's home screen shows the brand's icon and name, and the browser bar takes the brand colour.

## Make what is missing
- **Icons:** render them from the logo's SVG in the brand folder with `rsvg-convert` or `sharp`: 192 and 512 px on the brand background, and a maskable 512 with the mark inside the central 80 % safe zone. Use the mark rather than the wordmark when the brand has one.
- **Colours:** `theme_color` and `background_color` from the design system's tokens (the brand's primary and the page background), not picked by eye. The page's `<meta name="theme-color">` takes the same token; where the site has a dark theme, add a second tag with `media="(prefers-color-scheme: dark)"`.
- **Name:** the site's name as the site states it (its title or Organization name); `short_name` up to 12 characters.
- In a repo serving several sites, each site gets its own manifest with its own name, icons and colours.

## Stacks
- **Next.js:** `app/manifest.ts` returning `MetadataRoute.Manifest`; Next serves `/manifest.webmanifest` and adds the link. Icons in `public/` (or `app/icon-*.png`). For several sites in one app, build it from the site's config by host. The theme colour goes in `export const viewport: Viewport = { themeColor: '#…' }` in the root layout (or an array with `media` for light and dark); not in `metadata`, which Next 14+ ignores for it. Formerly the `brand/theme-color` item.
- **Payload + Next:** the same, with the name from the site's settings global.
- **Astro / static:** `public/site.webmanifest`, and `<link rel="manifest" href="/site.webmanifest">` and `<meta name="theme-color">` in the layout's `<head>`.

## Hand off only when
Never: the manifest is made from the logo and the design tokens. If the repo has no logo, that is `ai-ready/brand-assets` failing.

## Don't
- Don't point icons at another host (the CMS) that previews can't reach.
- Don't set `display: standalone` on a site that isn't built to run without the browser's back button; `browser` or `minimal-ui` is fine.

## Owning layer
- **Site:** `app/manifest.ts` (or `public/site.webmanifest`), the icon files, and the root layout's `viewport.themeColor`.
- **Toolkit (payload-www):** the manifest route and theme colour, when the toolkit builds them from each site's settings: fix it there once.
- **UI library (modo-ui):** the design tokens the colours come from; read them, don't redefine them in the site.
- **Person:** only a brand that has no logo at all.

## Forbidden shortcuts
- Icons whose JSON `sizes` claims 192 or 512 but whose pixels are smaller (a 1×1 PNG, a 180 px icon relabelled).
- An HTML page or a JSON error served under the icon URL with an image content type.
- A theme colour that is a bare word (`red`) or a hex not in the design tokens, or a `<meta name="theme-color">` different from the manifest's `theme_color`.
- The starter's default icons or another brand's.
- One manifest with one site's name for every site a shared repo serves.
