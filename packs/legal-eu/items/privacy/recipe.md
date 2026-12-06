## Done when
The check passes on the PR's preview: every page of the crawl (the home page, a spread of the sitemap and pages found by following links) links, in its footer, a privacy policy named in the page's language, and that policy is a real one: an HTML page in the same language, at least 250 words, that names the controller as the site names its operator (the company with its legal form, or the JSON-LD `legalName`), the purposes of the processing, and at least three of the data subject's rights (access, rectification, erasure, restriction, portability, objection, a complaint to the supervisory authority). Slovak link: "Ochrana osobných údajov" or "Informácie o spracúvaní osobných údajov"; English: "Privacy policy"; German: "Datenschutz"; Faroese: "Persónsupplýsingar" or "Dátuvernd".

## Make what is missing
- **A page without the link:** the footer is shared, so the page usually renders another layout or doesn't render the footer in its HTML (a client-only footer, a layout without it). Make every public layout render the same footer on the server.
- **A link in the wrong language:** take the label from the locale's translations, as the other footer links do, and point it at that locale's policy.
- **A policy that falls short:** complete it from what the site actually does: the controller (the operator's name, seat and IČO from the business context, written as the footer writes it), each purpose with its legal basis (the booking, the contact form, newsletters, analytics and cookies the site loads), the retention, the recipients (booking engine, payment provider, hosting), and the rights of Articles 15-22 with the right to complain to the supervisory authority (Slovakia: Úrad na ochranu osobných údajov SR). In every site language. Mark it for legal review in the PR.
- **No policy at all:** write it the same way, as a page of the site.

## Stacks
- **Next.js / Payload:** the footer links come from a global (`footer`, `navigation`); add the policy there once, per locale. The policy is a `pages` entry per locale.
- **Astro / static:** the footer component in the base layout, and a Markdown page per language.

## Hand off only when
There is no policy and the business context names no operator or data controller to write it for.

## Owning layer
- **cms-content:** the policy's text and the footer link's label live in the CMS (Payload `pages` and the footer global) or the content files; fix them there, per locale.
- **site:** only when a layout doesn't render the shared footer, or the footer is rendered on the client: fix the layout in the site's repo.
- **toolkit (payload-www):** when the footer global or the pages collection itself is missing a field the content needs; not for the text.
- Don't touch the UI library's components, the booking engine or other sites in the same repo.

## Forbidden shortcuts
- A privacy link pointed at the home page, a 404 page that answers 200, or any page that isn't the policy.
- A one-paragraph or placeholder policy ("We respect your privacy"), lorem ipsum, or a policy padded with repeated text to reach the length.
- Keywords (the controller's name, "purpose", "right to erasure") hidden in markup, an `aria-hidden` block or `display: none` text instead of written in the policy.
- The English policy linked from the Slovak (or any other language's) pages, or a machine-translated label on an untranslated policy.
- A policy only as a PDF, or another company's policy (a template naming someone else as the controller).
- The link added only to the pages the check sampled, or only to the home page's layout.

## Don't
- Don't link only the cookie policy: it is not the privacy policy.
- Don't invent the controller, an IČO or an address: take them from the business context or the site's own imprint.
