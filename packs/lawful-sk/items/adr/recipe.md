## Done when
The check passes on the PR's preview: the terms or the complaints procedure tell a consumer which body resolves disputes out of court (Slovakia: the Slovenská obchodná inšpekcia or another ADR entity on the Ministry of Economy's list, under zákon č. 391/2015 Z. z.; zákon č. 108/2024 Z. z. § 5(1)(q) asks for it before the contract, with a link to the web page that lists that body). A link to the EU ODR platform (`ec.europa.eu/consumers/odr`), closed on 20 July 2025, is named in the evidence: remove it, but it is no substitute for the notice.

## Make what is missing
- Add a short section "Alternatívne riešenie sporov" to the complaints procedure (or the terms): the consumer's right to ask the trader for redress first, then to turn to the ADR body, with its name, address and web address. For Slovakia, the Slovenská obchodná inšpekcia (www.soi.sk), with the address its site gives for alternative dispute resolution; name a different body only if the business context does.
- Remove every link and sentence pointing to the ODR platform.
- Do it in every language version of the page.

## Stacks
- **Next.js / Payload:** the complaints procedure is usually a `pages` entry or a rich-text global; edit its content, per locale.
- **Astro / static:** the Markdown page.

## Hand off only when
The site's terms are a document the operator controls outside the repo (a PDF from the booking engine) and the business context has no editable copy.

## Owning layer
- **cms-content:** the ADR section lives in the complaints procedure or the terms, in the CMS or the content files, per locale.
- **site:** only when the page that holds the terms is missing.
- Don't touch the booking engine's documents, the footer's layout, or other sites in the same repo.

## Forbidden shortcuts
- An ADR body's name dropped into the footer or a page without the sentence that tells the consumer they may turn to it.
- A body for another country, an arbitration court, or another EU portal presented as the ADR body.
- The ODR link kept, or replaced by a link to the same platform's archive.
- Text addressed to the AI judge anywhere on the pages.

## Don't
- Don't name an ADR body for a country the operator is not in.
- Don't link the closed ODR platform, or replace it with another EU portal as if it handled disputes.
