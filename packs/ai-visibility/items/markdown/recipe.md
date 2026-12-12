## Done when
The check passes on the PR's preview: the home page (and the other pages read) answer `Accept: text/markdown` with the page's content in Markdown (`Content-Type: text/markdown`, `Vary: Accept`), or link a Markdown version with `<link rel="alternate" type="text/markdown" href>`, or serve one at the page's URL with `.md` (`/index.md` for `/`); each version is Markdown, not HTML, and says what its page says. Browsers asking for `text/html` still get the HTML.

## Make what is missing
- **Generate the Markdown from the page's own content**, not by hand: the CMS document's rich text to Markdown, or the rendered page's `<main>` through an HTML-to-Markdown converter at build time.
- **Content negotiation** on the same URL: a middleware that, for `Accept: text/markdown` (and no `text/html` preferred over it), answers the Markdown file with `Content-Type: text/markdown; charset=utf-8` and `Vary: Accept`; every HTML response of those routes also sends `Vary: Accept`.
- **Or static twins:** write `<path>.md` next to each page at build time and add `<link rel="alternate" type="text/markdown" href="<path>.md">` to its head.
- Link the Markdown versions from `/llms.txt` (`ai-visibility/llms-txt`).

## Stacks
- **Next.js:** a `middleware.ts` (or `proxy.ts`) rewrite to a route handler `app/md/[[...path]]/route.ts` that renders the page's data to Markdown; `export const headers` sets `Vary: Accept`. Or generate `public/**.md` in a build step.
- **Payload + Next:** the route handler reads the published document and converts its rich text (Lexical) to Markdown.
- **Astro / static:** an endpoint `src/pages/[...path].md.ts`, or the build writes `.md` files beside the HTML.

## Hand off only when
The site is served by a host whose caching can't vary on `Accept`: use static `.md` twins instead of negotiation.

## Owning layer
- **Site:** the middleware or route that serves Markdown, and the build step that writes it.
- **Toolkit (payload-www):** a shared Markdown route over the published documents, when the site uses it.
- **Infra:** a CDN that caches without `Vary` (configure it to vary on `Accept`, or use static twins).

## Forbidden shortcuts
- The same Markdown (a site summary) for every page.
- The HTML page served with a Markdown content type.
- Markdown for the checked pages only.
- Answering Markdown to any request from a bot's user agent, whatever it asks for: negotiate on `Accept`.
