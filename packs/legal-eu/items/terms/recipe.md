## Done when
The check passes on the PR's preview: the home page links, in its language, to the terms (Slovak: "Všeobecné obchodné podmienky", "Podmienky prenájmu", "Reklamačný poriadok"; English: "Terms and conditions", "Rental conditions"; German: "AGB"; Faroese: "Leigutreytir"), each linked page is an HTML page in that language of at least 250 words, and, when the site sells (prices, a cart, checkout or booking, Product/Offer data), together they say what the price is and how it is paid, how a consumer withdraws or cancels, and how complaints and liability are handled.

## Make what is missing
- **The link:** add it to the shared footer, labelled from the locale's translations, and to the booking flow's last step before payment.
- **A broken page:** restore the route or point the link at where the terms now live.
- **Terms that are a PDF:** publish the same text as a page of the site, per language; the PDF may stay as a download linked from it.
- **Terms that fall short:** add the missing section from facts the site and the booking engine already state: the prices (or where the price list is) and the payment methods; cancellation (storno) and, where it applies, the 14-day right of withdrawal or why it doesn't (car rental for a fixed date is exempt, Art. 16(l) of Directive 2011/83/EU: say so); the complaints procedure (reklamácia) and liability. Mark new legal text for review in the PR.
- **No terms at all:** they are a legal text. If the business context or the booking engine holds them (Camasys and similar engines keep the rental terms), publish those. Otherwise hand off.

## Stacks
- **Next.js / Payload:** the footer global and a `pages` entry for the terms, per locale.
- **Astro / static:** the footer component and a Markdown page.

## Hand off only when
The terms exist nowhere: not on the site, in the booking engine, nor in the business context.

## Owning layer
- **cms-content:** the terms' text and the footer link live in the CMS (Payload `pages`, the footer global) or the content files, per locale; fix them there.
- **site:** only when the route for the terms is missing or broken, or the footer isn't rendered.
- **person:** the operator decides what the terms say; a worker publishes text that exists, and drafts only the sections the site's own facts support, marked for review.
- Don't touch the booking engine's own terms, the UI library, or other sites in the same repo.

## Forbidden shortcuts
- A "Terms" link pointed at the home page, a soft 404, the privacy policy, or a page with a heading and a sentence.
- Terms padded with repeated or filler text, or keywords ("cena", "storno", "reklamácia") added without the substance around them.
- The terms in one language linked from every language's home page.
- Terms copied from another company, or written from scratch without the operator's facts.
- Only a PDF, or a third-party URL (the booking engine's terms page) as the only copy.

## Don't
- Never write terms from scratch or copy another company's.
- Don't link the terms only inside the booking engine: the consumer must reach them before starting a booking.
