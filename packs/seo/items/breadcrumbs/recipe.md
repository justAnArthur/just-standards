## Done when
The check passes on the PR's preview, and every inner page (anything but the home page of a language) carries a breadcrumb trail that is its real place in the site: a schema.org `BreadcrumbList` from a home page down the page's own URL path to the page itself, positions 1 to n, each step named as the visible breadcrumb on the page names it. Search results then show that trail instead of a raw URL. A site whose crawl finds no inner page is not applicable.

## Make what is missing
- **One function builds the trail from the route:** the home page, each parent section on the URL path, the page itself. Names are the sections' own titles in the page's language (`Domov › Vozový park › Škoda Octavia`); URLs are absolute.
- **The visible breadcrumb and the JSON-LD come from the same data:** render both from that function. A page with no visible breadcrumb gets one from the design system's breadcrumb component (or a plain `<nav aria-label="breadcrumb">` list styled like the site's small links).
- **Flat URLs** (`/octavia` for a car in the fleet): the trail follows the URL, so it is Home › Octavia; add the section to the URL (with a redirect) only if the site wants that hierarchy.
- `itemListElement`: `ListItem`s with `position` (from 1), `name` and `item` (the URL; optional on the last one, which is the page itself).
- Microdata on the visible trail (`itemscope itemtype="https://schema.org/BreadcrumbList"`, two `itemListElement`s at least) counts too.

## Stacks
- **Next.js:** a server `<Breadcrumbs>` component that renders the visible list and `<script type="application/ld+json">` from one array; the trail comes from the route segments and the documents' titles.
- **Payload + Next:** the parent chain from the nested-docs plugin's `breadcrumbs` field when the collection has it; otherwise the collection's listing page as the parent.
- **Astro / static:** the same component in the layout, from `Astro.url.pathname` and the page's title.

## Hand off only when
Nothing on this item needs a person: the trail is the site's own structure.

## Owning layer
- **The site:** the page templates and the breadcrumb helper.
- **UI library (ui):** the visible breadcrumb component, when the design system has one: use it, change it only there.
- **Payload + Next on the shared toolkit (payload-www):** the nested-docs breadcrumbs field and any JSON-LD builder the toolkit ships; section titles are CMS content.
- Don't touch: URLs (no renaming routes to fit a trail without redirects), other sites' templates in a shared repo.

## Forbidden shortcuts
- One fixed BreadcrumbList on every page, or one with names and positions that don't match the URL path.
- A trail of one item, or one that skips from the home page to the page when the URL has sections.
- Crumb names in the JSON-LD that the page doesn't show (a hidden `<nav>`, `display: none`).
- A last item pointing at another page than the one it's on.

## Don't
- List URLs that redirect or 404, or names that differ from the pages' own titles.
- Add `BreadcrumbList` to the home page.
