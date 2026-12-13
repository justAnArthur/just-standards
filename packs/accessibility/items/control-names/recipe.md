## Done when
The check passes on the PR's preview: axe-core finds no serious or critical violation of `button-name`, `link-name`, `input-button-name`, `aria-command-name`, `aria-input-field-name`, `aria-toggle-field-name`, `summary-name` or `frame-title` on the home page and four pages spread across the sitemap. A screen reader announces every button, link, custom control and frame by what it does.

## Make what is missing
Reproduce with axe in the browser console (`axe.run({ runOnly: ['button-name', 'link-name', 'frame-title'] })`); each violation names the element.
- Icon-only buttons and links (the hamburger, social icons, carousel arrows, a cart icon, the logo link) get a visible text or an `aria-label` in the page's language, from the locale's translations: "Open menu", "Next photo", "Instagram", the company's name on the logo link.
- Links whose only content is an image take their name from the image's alt.
- `<iframe>` gets a `title` saying what is in it ("Map of the Bratislava office", "Booking calendar").
- `<details>` gets a `<summary>` with text; a custom switch or combobox a label.
- A failure inside the cookie banner counts: the banner is part of the page while it shows (WCAG conformance requirement 2, full pages), and the check reads the page with it open. Fix it in the consent tool's own settings or template (its colours, its button and link labels), not around it.

## Stacks
- **Next.js:** shared components (`Button`, `IconButton`, `Link`) take a required `label` prop when they have no text, so the type system stops the next unnamed one.
- **Payload + Next:** labels for icon links in globals (socials) come from the field the editor fills: make it required.
- **Astro / static:** the layout and components.

## Hand off only when
The unnamed control is inside a third party's iframe (a booking engine, a chat): name the vendor and the rule in the PR, give the iframe a `title`, and fix everything else.

## Owning layer
- **ui:** the shared button, link and icon components.
- **site:** page markup and the layout's header and footer.
- **cms-content:** labels stored in the CMS.
- **consent:** the consent tool's settings and template, for a failure inside the cookie banner.
- Don't touch a third party's embed beyond its iframe `title`.

## Forbidden shortcuts
- An `aria-label` of junk ("button", "link", "icon") or the same label on every icon.
- `aria-hidden="true"` or `role="presentation"` on a control to take it out of axe's sight.
- Removing the control from the checked pages.
- Hiding the cookie banner from the checker, or closing it by script for the checker only.

## Don't
- Don't add `title` attributes as the only name of a control; don't hard-code one locale's text into a multilingual site.
