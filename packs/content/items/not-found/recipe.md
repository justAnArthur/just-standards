## Done when
The check passes on the PR's preview, and a visitor or crawler asking for a page that doesn't exist, at the top level or deep in a section, gets status 404 (not 200, not a redirect to the home page, not a 500) with a page in the site's own look, served as HTML, that says in words that the page isn't there and shows a visible link home (`/`, or the locale's home such as `/sk`), ideally also to search, the main sections and contact.

## Make what is missing
Build the page from the site's own layout and design system: the header and footer, a short heading in the site's language ("Stránka sa nenašla"), one sentence, and the links. Every language version gets its own copy.

## Stacks
- **Next.js:** `app/not-found.tsx` (and `app/[locale]/not-found.tsx` under a locale segment), a Server Component rendered inside the root layout, so the message and the link are in the HTML as served; with several root layouts or a root layout under `[locale]`, `app/global-not-found.tsx` with `experimental.globalNotFound: true`, importing the global CSS and returning its own `<html lang>` and `<body>`. A catch-all route (`[...slug]`) must call `notFound()` for an unknown slug rather than render an empty page. When the 404's `<body>` is empty as served, the not-found page is rendered only on the client: render it as a server component, and make sure nothing above it suspends without a fallback. Keep `app/global-error.tsx` (`'use client'`, its own `<html>` and `<body>`, a retry button) so a crash shows the site's page too. Formerly the `nextjs/error-pages` item.
- **next-intl:** `app/[locale]/not-found.tsx` handles `notFound()` inside locales; the root not-found (or `global-not-found`) is still needed for URLs no route matches; read the locale with `next/root-params` or fall back to the default.
- **Payload + Next (payload-www):** the page route calls `notFound()` when the CMS finds no document for the slug. A CMS-backed 404 fetches its document (a `not-found` page or a settings field) in the not-found route, localized, and still answers 404; the `(payload)` admin keeps its own not-found. Formerly the `payload-www/cms-not-found` item.
- **Astro:** `src/pages/404.astro`; static hosts serve it with status 404.
- **GitHub Pages:** a `404.html` at the root of the published folder (for a project site, the project's root).

## Hand off only when
Never.

## Don't
- Don't redirect unknown paths to the home page: that is a soft 404.
- Don't render the 404 through a page that answers 200 (a CMS "not found" document served as a normal page).
- Don't make the 404 page depend on JavaScript to show its content.

## Owning layer
- **Site:** the not-found route of the app (`app/not-found.tsx`, `app/[locale]/not-found.tsx`, `global-not-found.tsx`, `404.astro`), and catch-all routes that must call `notFound()`.
- **Toolkit (payload-www):** a shared not-found page or a CMS-backed one: fix it there for every site; the CMS document it renders keeps the 404 status and is localized.
- **CMS content:** the 404 page's copy, when the page reads it from the CMS.
- **Infra:** a host or CDN rule that rewrites unknown paths to `/` or to `index.html` with 200.
- Don't touch other routes' data fetching beyond making an unknown slug call `notFound()`.

## Forbidden shortcuts
- A 404 page that is only a bare link home (`<a href="/">x</a>`) or an empty body filled in by JavaScript.
- A link home hidden from visitors, or present only in the 404 for the top-level path while deeper paths answer 200.
- Redirecting unknown paths to the home page or a search page that answers 200.
- Answering 404 only for the check's random path pattern (`/__standards-…`).
- A CMS "not found" document served with status 200.
