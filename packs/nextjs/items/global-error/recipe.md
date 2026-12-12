## Done when
The check passes on the PR's branch: `app/global-error.tsx` (or `src/app/global-error.tsx`) is a Client Component that renders its own `<html>` and `<body>` with a short message in the site's language and a way to recover, and throwing in the root layout locally (`next build && next start`) shows it.

## Make what is missing
1. Create `app/global-error.tsx` with `'use client'` at the top and a default export taking `{ error, reset }` (Next 16.2+: `unstable_retry` as the docs show).
2. Render `<html lang="…"><body>…</body></html>`: the root layout isn't there, so neither are its fonts, styles or providers. Import the global CSS if the page needs it.
3. Say what happened in the site's language, offer a retry button and a plain `<a href="/">` home link, and report the error to the site's error tracking if it has one (`useEffect(() => report(error), [error])`).
4. Keep it free of anything that could throw again (no data fetching, no providers).

## Stacks
- **i18n:** the locale isn't known from the layout here; use the default language, or read it from `document.documentElement.lang` on the client.

## Hand off only when
Never: everything needed is in the repo.

## Owning layer
The app's `app/` folder. Not a shared UI package's error component imported without its own `<html>`/`<body>`.

## Forbidden shortcuts
- An empty global-error, one returning `null`, or one rendering only a fragment without `<html>` and `<body>`.
- Re-exporting an `error.tsx` that has no `<html>`/`<body>`.

## Don't
- Don't fetch data or wrap it in the root layout's providers: it renders when they failed.
