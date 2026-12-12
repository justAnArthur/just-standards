## Done when
The check passes on the PR's preview: axe-core finds no `autocomplete-valid` violation on the home page and four pages spread across the sitemap: every `autocomplete` value is a token HTML defines for the field's type (`name`, `email`, `tel`, `street-address`, `postal-code`, `bday`, `cc-number`…), or `off`.

## Make what is missing
- Fields for the visitor's own data get the token that says what they hold: `autocomplete="email"` on the e-mail field, `given-name`/`family-name`, `tel`, `address-line1`.
- A made-up value used to stop autofill (`autocomplete="nope"`, `"new-field"`): replace with the right token, or `off` where autofill would be wrong (a one-time code is `one-time-code`).

## Stacks
- **Next.js / Payload + Next / Astro / static:** the shared field component takes an `autoComplete` prop; the form definition sets it per field.

## Hand off only when
Never: the tokens are fixed by HTML.

## Owning layer
- **ui:** the shared field components.
- **site:** the site's forms.

## Forbidden shortcuts
- Removing `autocomplete` from personal-data fields to silence the rule.
- `autocomplete="on"` everywhere in place of the right token.

## Don't
- Don't fight the browser's autofill on fields for the visitor's own data.
