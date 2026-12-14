## Done when
The check passes on the PR's preview: on a site that sells, the pages of the crawl link (in the shared footer) an accessibility statement, an HTML page of at least 120 words that names the standard the site is measured against (WCAG 2.1 AA / EN 301 549) and the law (the European Accessibility Act, in Slovakia Act 351/2022, in Germany the BFSG). The evidence also names what the W3C model adds, which the fix should give too: how far the site conforms (fully, partially or not, with the known gaps), a way to report a barrier (an e-mail, a phone, a form or a contact link) and a date.

## Make what is missing
Write the statement from what the site is and what the checks found, in every site language:
- **Who and what:** the operator from the business context, the site's domain, the services it offers online (booking a car or van).
- **The standard:** "This site aims to conform to WCAG 2.1 level AA (EN 301 549 v3.2.1), as the European Accessibility Act (Directive (EU) 2019/882) and Act No. 351/2022 Coll. require."
- **Status:** partially or fully conformant. List the known gaps honestly from the `accessibility` items still failing (axe rules, keyboard, third-party widgets such as the booking engine), each with what is being done.
- **Feedback:** how to report a barrier (the contact e-mail and phone from the business context, as a `mailto:` and `tel:` link) and the date of the last review.
- **Enforcement:** the market-surveillance authority the national law names for services, with how to contact it; take its name from the law itself (Act 351/2022 in Slovakia), not from memory.
Link it in the shared footer next to the privacy policy: "Vyhlásenie o prístupnosti" (sk), "Accessibility statement" (en), "Erklärung zur Barrierefreiheit" (de), and the Faroese from the site's own translations.

## Stacks
- **Next.js / Payload:** a page in the CMS's pages collection per locale, and the footer link in the footer global.
- **Astro / static:** a page in `src/pages/[lang]/` and the footer component.

## Hand off only when
The business context names no operator or contact to put in the statement. Mark the text for legal review in the PR.

## Owning layer
- **cms-content:** the statement's text and the footer link live in the CMS (Payload `pages`, the footer global) or the content files, per locale.
- **site:** only when a layout doesn't render the shared footer, or the route is missing.
- Don't fix accessibility gaps in this item (they belong to the `accessibility` pack's items), don't touch the UI library or the booking engine, and don't change other sites in the same repo.

## Forbidden shortcuts
- An "Accessibility" link to a page that only mentions WCAG, a badge, or a one-line promise.
- Claiming full conformance while `accessibility` items fail, or a status sentence with no gaps listed when there are known gaps.
- A statement copied from another company or a generator without the operator's name, contact and date.
- A contact that goes nowhere (a `mailto:` of an address the business context doesn't name, a form that posts nowhere).
- The link only on the home page, or only on the pages the check sampled.
- A statement only as a PDF.

## Don't
- Don't claim full conformance while `accessibility` items fail.
- Don't link a generic statement of another company or a PDF.
