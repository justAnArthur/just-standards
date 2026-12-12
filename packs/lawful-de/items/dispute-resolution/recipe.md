## Done when
The check passes on the PR's preview: the home page's footer, the imprint or the general terms (AGB) hold a sentence in which the operator says whether it is willing or obliged to take part in dispute resolution before a consumer conciliation body ("Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen."), and, where it takes part, names that body with its address and web site.

## Make what is missing
- Take the operator's decision from the business context: whether it takes part, and before which body (the Universalschlichtungsstelle des Bundes, or a sector's own: the Schlichtungsstelle Energie, the Versicherungsombudsmann, the söp for travel). Never decide it for the operator.
- Put the sentence in the imprint and at the end of the AGB, in every language of the site.
- Remove the link to the EU ODR platform and the sentence that introduces it: the platform closed on 20 July 2025; the evidence names the pages that still link it.

## Stacks
- **Next.js / Payload:** the imprint and the AGB are `pages` entries or rich-text globals; edit their content, per locale.
- **Astro / static:** the Markdown pages.
- **Shopify / WordPress:** the "Legal notice" and "Terms of service" policies, or the theme's legal pages.

## Hand off only when
The business context doesn't say whether the operator takes part: only the operator can decide it.

## Owning layer
- **cms-content:** the sentence lives in the imprint or the AGB, in the CMS or the content files, per locale.
- **site:** only when the page that holds the imprint or the terms is missing.
- **person:** the operator decides whether to take part; a worker writes what the operator decided.
- Don't touch other sites in the same repo, or the shop system's own documents.

## Forbidden shortcuts
- The word "Verbraucherschlichtung" or "Streitbeilegung" dropped into a page without the operator's stance.
- Stating that the operator takes part without the business context saying so, or naming a body without its address and web site.
- Keeping the ODR platform's sentence in place of the statement.
- The statement only on the pages the check reads, hidden from visitors.

## Don't
- Don't claim the operator is exempt (ten or fewer employees) unless the business context says so.
