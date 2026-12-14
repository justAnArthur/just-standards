## Done when
The check passes on the PR's preview, and a visitor or crawler asking for a page that doesn't exist, at any depth (`/x`, `/blog/x`, `/a/b/x`, `/a/b/c/x`), gets status 404 (not 200, not a redirect to the home page, not a 500). What that page shows is `content/not-found-page`'s.

## Stacks
- **Next.js:** `app/not-found.tsx` (and `app/[locale]/not-found.tsx` under a locale segment); with several root layouts or a root layout under `[locale]`, `app/global-not-found.tsx` with `experimental.globalNotFound: true`. A catch-all route (`[...slug]`) must call `notFound()` for an unknown slug rather than render an empty page with 200. Keep `app/global-error.tsx` so a crash shows the site's page, not a bare 500. Formerly the `nextjs/error-pages` item.
- **next-intl:** `app/[locale]/not-found.tsx` handles `notFound()` inside locales; the root not-found (or `global-not-found`) is still needed for URLs no route matches.
- **Payload + Next (payload-www):** the page route calls `notFound()` when the CMS finds no document for the slug. Formerly the `payload-www/cms-not-found` item.
- **Astro:** `src/pages/404.astro`; static hosts serve it with status 404.
- **GitHub Pages:** a `404.html` at the root of the published folder (for a project site, the project's root).
- **SPA on a static host (Netlify, Vercel, S3/CloudFront):** a rewrite of every path to `index.html` with 200 is the soft 404: list the app's routes in the rewrite, and serve the 404 page with status 404 for the rest.

## Hand off only when
Never.

## Owning layer
- **Site:** the not-found route of the app and catch-all routes that must call `notFound()`.
- **Toolkit (payload-www):** a shared not-found page or a CMS-backed one: fix it there for every site; it keeps the 404 status.
- **Infra:** a host or CDN rule that rewrites unknown paths to `/` or to `index.html` with 200.
- Don't touch other routes' data fetching beyond making an unknown slug call `notFound()`.

## Forbidden shortcuts
- Redirecting unknown paths to the home page or a search page that answers 200.
- Answering 404 only for the check's random path pattern (`/__standards-…`), or only at some depths while others answer 200 (a catch-all route at one depth).
- A CMS "not found" document served with status 200.
- Turning a 500 into a 404 by catching every error: a crash on a page that exists must stay visible.

## Don't
- Don't redirect unknown paths to the home page: that is a soft 404.
- Don't render the 404 through a page that answers 200.
