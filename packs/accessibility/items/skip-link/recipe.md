## Done when
The check passes on the PR's preview: on every page (the home page and pages from the sitemap), the first or second Tab focuses a link such as "Skip to content" (in the page's language) that becomes visible when focused and points at the main content, and Enter on it moves focus there.

## Make what is missing
- Add, as the first element of `<body>` in the shared layout: `<a href="#main" class="skip-link">{t('skipToContent')}</a>`, and `id="main"` (with `tabindex="-1"` so focus moves there) on the `<main>` element of every layout.
- Hide it until focused, not with `display: none`: `.skip-link { position: absolute; left: 1rem; top: -100px } .skip-link:focus { top: 1rem; z-index: 1000 }`, styled with the design system's button tokens.
- Translate the label for every locale: "Preskočiť na obsah" (sk), "Skip to content" (en), "Zum Inhalt springen" (de), and Faroese from the site's translations.

## Stacks
- **Next.js (App Router):** in `app/[lang]/layout.tsx`, before the header; the label from the dictionary the layout already loads.
- **Payload + Next:** the same layout; the label can live in the site's translations, not in a Payload global.
- **Astro / static:** the base layout.

## Hand off only when
Never: the link and its label come from the repo.

## Owning layer
- **site:** the shared root layout (the link first in `<body>`, `id="main"` on `<main>` of every layout) and its label in the site's translations.
- **toolkit (payload-www):** when the layout comes from the shared toolkit, add it there once.
- **ui:** the link's focus style from the design system's button tokens.
- Don't touch the header's links or the cookie banner's markup for this item.

## Forbidden shortcuts
- A skip link to an empty anchor (`<div id="main"></div>`) at the top instead of the main content.
- A skip link on the home page only, while the other layouts lack it.
- A link hidden with `display: none` or `visibility: hidden` even when focused.
- A link whose `href` points at an id no page renders.

## Don't
- Don't use `display: none` or `visibility: hidden` on the focused state: it must appear.
- Don't point it at `#` or an id no layout renders.
- Don't put the cookie banner before it in the DOM order of the layout.
