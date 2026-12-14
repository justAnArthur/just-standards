## Done when
The check passes on the PR's preview: on the home page and two pages from the sitemap, at 320 CSS pixels wide (a phone layout, the size a 1280 px desktop has at 400 % zoom), the page doesn't scroll sideways. Content that needs two dimensions (a data table, a map, a wide image) scrolls inside its own box.

## Make what is missing
The evidence names the elements reaching furthest past the right edge. Usual causes:
- A fixed `width` or `min-width` in px on a container, a hero or a form: `max-width: 100%` and fluid widths.
- Long unbroken text (an e-mail, a URL, an IBAN): `overflow-wrap: anywhere`.
- Images and embeds without `max-width: 100%; height: auto`.
- Tables: wrap in a `div` with `overflow-x: auto`, `tabindex="0"`, a `role="region"` and a label.
- Off-canvas menus left in the flow: `position: fixed` with `transform`, and hidden (`inert`, `visibility: hidden`) while closed.

## Stacks
- **Next.js + Tailwind:** `max-w-full`, `min-w-0` on flex children, `break-words`; check the root layout's containers.
- **Payload + Next:** rich-text tables in the serializer get the scrolling wrapper.
- **Astro / static:** the base stylesheet.

## Hand off only when
The overflowing element is a third party's widget with a fixed width: name the vendor in the PR and contain it in a scrolling box.

## Owning layer
- **site:** the layout and page templates.
- **ui:** components with fixed widths.

## Forbidden shortcuts
- `overflow-x: hidden` on `html` or `body` to stop the scroll while content stays cut off.
- A viewport meta with a fixed width or `initial-scale` under 1 so the page is shrunk instead of reflowed.
- A layout fixed only on the checked pages.

## Don't
- Don't hide content at small widths that larger widths show, unless it is repeated elsewhere on the page.
