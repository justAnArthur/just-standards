## Done when
The check passes on the PR's preview: axe-core finds no serious or critical `label` or `select-name` violation on the home page and four pages spread across the sitemap. Every input, select and textarea a visitor can fill has a label a screen reader reads and voice control can name.

## Make what is missing
- A visible `<label for>` (or the field inside its `<label>`) from the form's translations: "Pick-up date", not "Date".
- When the design has no visible label (a search box with an icon button), `aria-label` or `aria-labelledby` pointing at the visible heading.
- A placeholder is a hint, not a label: keep the label even when the placeholder repeats it.

## Stacks
- **Next.js:** the shared `Field`/`Input` component renders the label and wires `htmlFor` with `useId()`; make `label` a required prop.
- **Payload + Next:** form-builder fields render their `label`; make it required in the form block.
- **Astro / static:** the form components.

## Hand off only when
The field is inside a third party's iframe (a payment or booking widget): name the vendor and the rule in the PR, and fix everything else.

## Owning layer
- **ui:** the shared form field components.
- **site:** the site's own forms (search, newsletter, contact, booking).
- **toolkit (payload-www):** the shared form block.

## Forbidden shortcuts
- A label hidden with `display: none` (it then names nothing) or an empty `<label>`.
- `aria-label` of junk ("input", "field") or the field's `name` copied in.
- `aria-hidden` on a field or removing it from the checked pages.

## Don't
- Don't put two labels on one field; don't hard-code one locale's text in a multilingual form.
