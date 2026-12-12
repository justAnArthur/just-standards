## Done when
The check passes on the PR's preview: every font face the home page loads has `font-display: swap`, `fallback` or `optional`, and every font file it fetches is WOFF2 by its bytes. A page that loads no web fonts is not applicable.

## Make what is missing
- **font-display:** add `font-display: swap` (or `optional`, which never swaps late and so never shifts the layout) to each `@font-face` rule.
- **Google Fonts:** add `&display=swap` to the stylesheet URL; better, self-host the fonts (one less origin to connect to).
- **WOFF2:** convert TTF/OTF/WOFF files (`woff2_compress`, `fonttools ttLib.woff2 compress`) and list only the WOFF2 `src` in `@font-face`: every browser in use supports it.
- **Size:** subset to the scripts the site is written in (`unicode-range`, `pyftsubset`), and load only the weights in use.

## Stacks
- **Next.js:** `next/font` (`next/font/google` or `next/font/local`): it self-hosts, subsets, writes `font-display: swap` and serves WOFF2.
- **Astro:** the Fonts API, or `@fontsource` packages, which ship WOFF2 with `font-display: swap`.
- **WordPress:** the theme's `theme.json` `fontFace` entries take `fontDisplay`; plugins that load Google Fonts usually have a "display swap" setting.

## Hand off only when
A third party's widget loads its own fonts (a chat or booking widget): name it in the PR.

## Owning layer
- **site:** the `@font-face` rules or the font loader, and the font files.
- **ui:** a shared design system that ships the fonts.
- Don't change the typeface the brand uses.

## Forbidden shortcuts
- Removing the web fonts from the home page only, while other pages keep them.
- Loading the fonts from a script after the load event so they aren't counted.
- A WOFF2 file name or `font/woff2` content type on a TTF file.

## Don't
- Don't use `font-display: block` for text: icon fonts are better replaced with SVG icons.
