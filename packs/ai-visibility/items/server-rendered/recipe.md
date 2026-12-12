## Done when
The check passes on the PR's preview: every crawled page's HTML as served, before any JavaScript runs, has its own main content (and the `h1` a browser shows, when it shows one) (at least 120 words in `<main>`, or in the body outside header, nav and footer, unless the page is that short in a browser too: a form or a thank-you page whose text is all in the HTML), not filler and not the same shell on every page; the text a browser shows once the page is rendered is mostly in the HTML as served already (what sits in `<script>` tags, such as Next's flight data, isn't text: only what lands on the page counts); and what Googlebot and GPTBot get on the home page is compared and reported (asked for from the checker's address, a firewall may refuse them, so a difference is not failed): serve them what a browser gets. `curl <url>` shows what a visitor reads.

## Make what is missing
- Find what renders on the client only: a page or layout marked `'use client'` that fetches in `useEffect`, a component loaded with `dynamic(..., { ssr: false })`, a `useSearchParams()` without a `<Suspense>` boundary (Next then bails out to client rendering and the HTML carries an empty boundary), or a SPA that mounts into `<div id="root">`.
- Move the data fetching to the server (a server component, `getStaticProps`, a loader) and keep only the interactive parts as client components.
- Render the `h1` and the copy the page already has into the HTML; don't write new copy.

## Stacks
- **Next.js (app router):** pages are server components by default; push `'use client'` down to the leaf that needs state. Wrap `useSearchParams()` users in `<Suspense>` with a fallback that still shows the content.
- **Next 16 with cacheComponents:** use `'use cache'` on the fetcher rather than route segment config.
- **Vite / React SPA:** prerender the public routes (`vite-plugin-ssr`/Vike, `react-snap`, or moving to Astro or Next for the marketing pages).
- **Astro:** components are server-rendered unless a `client:only` directive says otherwise; use `client:load` instead.

## Hand off only when
Never: the content is in the repo, it only renders in the wrong place.

## Don't
- Don't hide a copy of the text for crawlers only (cloaking): what the HTML says must be what visitors see.
- Don't pad the page with filler to reach the word count.

## Owning layer
- **Site:** the page and layout components: data fetching on the server, `'use client'` pushed down to the interactive leaves, `<Suspense>` boundaries with content.
- **Toolkit (payload-www):** shared blocks and the CMS page renderer, when they render on the client only.
- **UI library (modo-ui):** a component that renders its content only after mount: fix it there.
- **Infra:** a CDN or middleware that serves crawlers a different response.

## Forbidden shortcuts
- Filler (lorem ipsum, keyword lists) in the shell to reach the word count while the real content comes in a script.
- One static paragraph in the layout, the same on every page.
- A prerendered copy served to crawlers only (user-agent sniffing): cloaking.
- Text in a `<noscript>` block or a hidden element that visitors never see.
