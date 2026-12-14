## Done when
The check passes on the PR's preview, and a visitor who asks for a page that doesn't exist, at any depth, sees a page in the site's own look, served as HTML, that says in words that the page isn't there and shows a visible link home (`/`, or the locale's home such as `/sk`), ideally also to search, the main sections and contact. A page drawn only by JavaScript (an empty body as served) may look right to a visitor, but the check can't read it and reports an error: render it on the server.

## Make what is missing
Build the page from the site's own layout and design system: the header and footer, a short heading in the site's language ("Stránka sa nenašla"), one sentence, and the links. Every language version gets its own copy.

## Stacks
- **Next.js:** `app/not-found.tsx` (and `app/[locale]/not-found.tsx`), a Server Component rendered inside the root layout, so the message and the link are in the HTML as served; `app/global-not-found.tsx` imports the global CSS and returns its own `<html lang>` and `<body>`. When the 404's `<body>` is empty as served, the not-found page is rendered only on the client: render it as a server component, and make sure nothing above it suspends without a fallback.
- **next-intl:** read the locale with `next/root-params` in the root not-found, or fall back to the default.
- **Payload + Next (payload-www):** a CMS-backed 404 fetches its document (a `not-found` page or a settings field) in the not-found route, localized, and still answers 404.
- **Astro:** `src/pages/404.astro` with the site's layout.
- **GitHub Pages:** `404.html` with the site's header and footer.

## Hand off only when
Never.

## Owning layer
- **Site:** the not-found route of the app (`app/not-found.tsx`, `app/[locale]/not-found.tsx`, `global-not-found.tsx`, `404.astro`, `404.html`).
- **Toolkit (payload-www):** a shared not-found page: fix it there for every site.
- **CMS content:** the 404 page's copy, when the page reads it from the CMS.
- Don't touch the status: that is `content/not-found`'s.

## Forbidden shortcuts
- A 404 page that is only a bare link home (`<a href="/">x</a>`).
- A link home hidden from visitors, or present only in the 404 for the top-level path.
- Text written only for the check (hidden, or a word count padded with filler).

## Don't
- Don't make the 404 page depend on JavaScript to show its content.
