## Done when
The check passes on the PR's preview, and an AI tool reading `/llms.txt` gets a short, true map of the site in the llmstxt.org format: a text file (not an HTML page) starting with an `# H1` that names the site as its title or site name does, a `> ` one-paragraph summary, then `## ` sections of Markdown links to the site's own pages (or their Markdown twins, `page.md`), each answering 200 with that page (not the home page, not a not-found page served with 200), with a short note; the links cover at least half the sections the home page's navigation has; the whole file stays under 100,000 characters, past which agents cut it. Relative links resolve against a `Base URL:` line in the top section when there is one (llmstxt.org v2.1), else against `/llms.txt` itself.

## Make what is missing
Build it from the sitemap and the pages' own content, in the site's main language: what the business is, who it serves, where it operates, and links to the pages a customer needs (offer, prices, locations, contact, terms, FAQ). Keep it under a few hundred lines. For a CMS-driven site, generate it so new pages appear without a hand edit.

## Stacks
- **Next.js:** `public/llms.txt`, or a route handler `app/llms.txt/route.ts` (outside any `[locale]` segment) that builds it from the routes.
- **Payload + Next:** the route handler reads the published pages and the site-settings global.
- **Astro / static:** `public/llms.txt`.

## Hand off only when
Never.

## Don't
- Don't write facts from memory: every claim comes from the site or the business context.
- Don't link to pages that 404 or redirect, or to another site's host.

## Owning layer
- **Site:** `public/llms.txt` or a route handler (`app/llms.txt/route.ts`) that builds it from the site's routes and settings.
- **Toolkit (payload-www):** a shared llms.txt route reading each site's published pages: fix it there once.
- **CMS content:** the summary and the notes, when they come from site settings.

## Forbidden shortcuts
- `# x` or any heading that doesn't name the site, followed by filler.
- Links to pages that 404, redirect to the home page, answer the home page or a not-found page with 200 (a catch-all route), or sit on another host.
- A map of one or two links that leaves out the site's sections.
- The router's HTML page (a soft 404) answering at `/llms.txt`.
- Facts written from memory rather than from the site.
