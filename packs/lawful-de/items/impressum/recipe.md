## Done when
The check passes on the PR's preview: every page of the crawl links an imprint labelled "Impressum" (or "Imprint", "Anbieterkennzeichnung", "Legal notice"), directly or through a page it links such as "Kontakt", and the imprint page states, in plain text: the operator's name (for a company with its legal form: "Acme Software GmbH"), the address where it is established with its postcode, an e-mail address, for a GmbH, UG, AG, eG or e.V. who represents it ("Geschäftsführer: …", "vertreten durch …"), for a company in a register the register court and number ("Amtsgericht Charlottenburg, HRB 123456 B"), and a USt-IdNr. in its format when one is given.

## Make what is missing
- Take every fact from the business context, the commercial register entry or the operator's existing documents (the AGB, invoices). Never from memory, and never invent a register number or a VAT ID.
- One imprint page per site, per language ("Impressum" in German, "Imprint" or "Legal notice" in English), linked from the shared footer of every layout, including the shop's checkout and landing pages.
- Write the e-mail address as text or a `mailto:` link; an address in brackets ("info (at) acme.de") or behind Cloudflare's e-mail protection is read too, an address only in an image is not.
- Add the phone or another quick way to reach the operator, and what the activity adds (the supervisory authority, the chamber and professional rules of a regulated profession): the check doesn't read them, the law asks for them.

## Stacks
- **Next.js / Payload:** an `impressum` page in the CMS's pages collection per locale, its facts from the site's settings global (the same that fills the footer and the JSON-LD `Organization`), the link in the footer global.
- **Astro / static:** a page in `src/pages/impressum.astro` (and `/en/imprint`), the link in the footer component.
- **WordPress / Shopify:** the theme's footer menu and a page; Shopify's "Legal notice" policy page is fine when linked from the footer.

## Hand off only when
The business context doesn't hold the register court and number or the representative of a company: they are facts only the operator has.

## Owning layer
- **cms-content:** the imprint's text and the footer link, in the CMS or the content files, per locale.
- **site:** only when a layout doesn't render the shared footer, or the route is missing.
- **person:** the operator confirms the facts; a worker publishes facts that exist.
- Don't touch the privacy policy (it is `lawful-eu/privacy`'s) or other sites in the same repo.

## Forbidden shortcuts
- An "Impressum" link to the home page, the contact form or a page with the brand only.
- Facts in an image, in a PDF, or only in the JSON-LD.
- A register number, VAT ID or representative made up or copied from another company.
- The link only on the home page, or only on the pages the check crawled.
- Hiding the imprint from visitors (a link styled away, `display: none`) while the check still reads it.

## Don't
- Don't merge the imprint into the privacy policy page: link each on its own.
- Don't add the operator's private address of a sole trader without the business context saying it is the address where the business is established.
