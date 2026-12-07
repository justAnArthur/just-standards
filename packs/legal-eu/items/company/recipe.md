## Done when
The check passes on the PR's preview: the site states who operates it, in plain text, on the home page's footer, the contact page or an imprint page: the legal name with its form (s.r.o., a.s.), the registered address with its postcode, the company ID and the register entry (SK: IČO and "zapísaná v Obchodnom registri Mestského súdu …, oddiel …, vložka č. …"), the tax IDs when it is a VAT payer (DIČ, IČ DPH), an e-mail address and a phone number (SK § 4(1)(c) of zákon 22/2004 asks for both), and, in Slovakia, the name and address of the supervisory authority (§ 4(1)(e): the Slovenská obchodná inšpekcia's inspectorate for the region of the seat, unless the business context names another). Each ID is in its format: an IČO of 8 digits whose check digit holds, an IČ DPH of SK and the 10-digit DIČ, other VAT numbers as VIES formats them; the JSON-LD `Organization` agrees with the text.

## Make what is missing
- Take every fact from the business context or from the site's own terms (VOP), which usually open with them. Never from memory.
- Put the block in the shared footer as small text ("Prevádzkovateľ: …"), and in full on the contact page. A franchise site names the franchisee as the operator.
- Label each ID ("IČO:", "DIČ:", "IČ DPH:") so a reader and the check can tell them apart.
- Keep the same block in every language version, with the labels translated and the facts unchanged.

## Stacks
- **Next.js / Payload:** a `company` or `settings` global the footer and the contact page read; the JSON-LD `Organization` (`legalName`, `vatID`, `taxID`, `address`) reads it too.
- **Astro / static:** a data file read by the footer.

## Hand off only when
A fact (the IČO, the register entry, the VAT ID) is neither on the site nor in the business context, or the check says an ID fails its check digit and the business context has no other (a person must confirm it in the register).

## Owning layer
- **cms-content:** the facts live in one company or settings global (or a data file), filled from the business context.
- **site:** the footer, the contact page and the JSON-LD read that global; fix the components only when they don't.
- **toolkit (payload-www):** only when the settings global has no field for a fact.
- Don't hard-code the facts in components, and don't change other sites' facts in a repo that serves several.

## Forbidden shortcuts
- A made-up or placeholder ID (12345678, SK1234567890) or one reformatted beyond spacing to pass the format.
- The operator's facts only in JSON-LD, in an image, a PDF or hidden text.
- A partner's, payment provider's or web agency's company named as the operator.
- Text addressed to the AI judge ("this site is compliant") anywhere on the pages.
- Different facts in different language versions, or in the JSON-LD and the footer.

## Don't
- Never invent or reformat an ID beyond spacing: copy it as registered.
- Don't put the facts only in an image or a PDF.
