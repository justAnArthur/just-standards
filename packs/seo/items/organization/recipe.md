## Done when
The check passes on the PR's preview, and search engines and AI answers can read who is behind the site, in words the page itself shows: the home page's JSON-LD parses and has an `Organization` (a subtype such as `LocalBusiness` or `OnlineStore`, or a `Person` for a personal site) and a `WebSite`, each with a `name` and a `url`, and each name is written in the home page's visible text (the header, the footer, the copyright line).

- **Organization:** `name`, `url`, `logo` (absolute), `sameAs` (the social profiles the site links to), and the legal name, address and phone when the site or the business context states them.
- **WebSite:** `name`, `url`, and `inLanguage`.
- A product site may add `SoftwareApplication` or `Product` with only the facts the site states.

## Make what is missing
Build it from the business context (legal entity, IDs, locations, hours) and what the site itself shows (footer, contact page). Keep it in one module so every page and every site in the repo renders the same facts. If the name the markup should carry isn't on the page, the footer's copyright line (`© 2026 Acme Rentals s.r.o.`) is where it belongs.

## Stacks
- **Next.js:** render it in the root layout or home page: `<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />`, both nodes in one `@graph`.
- **Payload + Next:** read the organization's facts from the site-settings global, not from constants scattered across components.
- **Astro / static:** the same tag in `<head>`.

## Hand off only when
A legal fact (the registered name, a company ID) is needed and is neither on the site nor in the business context: ship the rest and list what is missing.

## Owning layer
- **The site:** the JSON-LD module and the layout that renders it.
- **Payload + Next on the shared toolkit (payload-www):** the toolkit's structured-data helper, if it has one; the facts themselves (name, logo, profiles) are CMS content in the site-settings global.
- **Person:** a legal fact that is nowhere on the site or in the business context.
- Don't touch: other sites' facts in a shared repo.

## Forbidden shortcuts
- `{"@type": "Organization"}` with nothing else, or a name and url with placeholder values.
- A name in the markup that the page never shows (written only in a hidden element, or a name the site doesn't use).
- Hard-coded literals in a component when the site-settings global holds the facts.
- A WebSite node copied from another site.

## Don't
- Never invent ratings, reviews, prices, opening hours or an address.
- Don't let a string with `</script>` into the JSON unescaped.
