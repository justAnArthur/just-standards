## Done when
The check passes on the PR's branch, `next build` succeeds and the cached pages render on the preview with the per-visitor parts still per visitor: no route segment file under `app/` (page, layout, route, template, default) exports `dynamic`, `dynamicParams`, `revalidate`, `fetchCache` or `runtime` (in any form), every `generateStaticParams` returns at least one param, and every function, component or file marked `'use cache'` is async and reads no `cookies()` or `headers()`, directly or through a helper. An app without `cacheComponents` is not applicable.

## Make what is missing
**Route segment config**, said the cacheComponents way:
- **`revalidate = N`:** `'use cache'` at the top of the data function the page awaits, with `cacheLife({ revalidate: N })` or the nearest profile, and `cacheTag()` for the tag the CMS webhook revalidates.
- **`dynamic = 'force-dynamic'`:** delete it. A page is dynamic wherever it reads `cookies()`, `headers()`, `searchParams` or uncached data; wrap that part in `<Suspense>`. If nothing may be cached, `await connection()` from `next/server` before the read.
- **`dynamic = 'force-static'` / `'error'`, `fetchCache`:** delete them; cache the data function with `'use cache'`.
- **`runtime`:** delete it, even `'nodejs'`; edge behaviour moves to `proxy.ts`.
- **`dynamicParams`:** delete it; call `notFound()` when the resource doesn't exist.
- **`generateStaticParams` returning `[]`:** return at least one real param (the most visited slug, the default locale).

**'use cache' scopes:**
- **A request read inside, or a helper that does one:** read the value in the uncached caller and pass it in as an argument, which becomes part of the cache key: `const locale = (await cookies()).get('locale')?.value; return prices(locale)`.
- **A file-level `'use cache'` with a request read:** move that function to a file without the directive.
- **A sync cached function:** add `async`; in a file-level `'use cache'` file every exported function must be async, and constants go elsewhere.
- **Data that really is per user and can't be passed in:** `'use cache: private'`, with a comment saying why.

## Stacks
- **Next 16:** `cacheLife` and `cacheTag` come from `next/cache`.
- **next-intl:** pass `locale` in; `getTranslations({ locale, namespace })` inside the cached function, not the request-bound `getTranslations()`.
- **Payload + Next:** cache the repo's query helper (the function wrapping `payload.find`), not the page; it takes `draft` as an argument, with `draftMode()` read outside. Tag it with the collection's slug so the `afterChange` revalidation hooks reach it.

## Hand off only when
The build needs a secret the worktree doesn't have to prove it works: rely on the PR's CI build and say so in the PR.

## Owning layer
- **Next.js site:** the app's `app/` segments and its data functions (`src/lib/`, the query helpers).
- **Payload + Next (payload-www):** a cached query helper the toolkit ships is fixed in the toolkit and released; the site passes request values into it rather than wrapping it.
- Don't touch `next.config`'s `cacheComponents` flag: the item is about living with it, not opting out.

## Forbidden shortcuts
- Turning `cacheComponents` off (or never on) to make the cell stop failing.
- Exporting the segment config through `export { dynamic }` or re-exporting it from another file.
- Moving `cookies()` / `headers()` into a helper the cached function calls.
- Removing `'use cache'` so the page silently goes dynamic, or switching to `'use cache: private'` without a reason.
- Passing a cookie store or headers object in as an argument instead of the plain values.

## Don't
- Don't move the export to a file outside `app/`: it is still read from the segment.
- Don't cache a function that reads per-visitor data: the first visitor's answer would be served to all.
