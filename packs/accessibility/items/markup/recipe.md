## Done when
The check passes on the PR's preview: axe-core finds none of the item's rules violated (ARIA attributes, roles and their required parents and children, lists, definition lists, data tables, duplicate ARIA ids, unique frame titles, one label per field, label in name, valid `lang` on parts, overridable inline spacing) on the home page and four pages spread across the sitemap.

## Make what is missing
Reproduce with axe in the browser console; the evidence names each rule and how many nodes fail.
- **aria-*:** remove ARIA that doesn't fit the element rather than adding more; a native element (`<button>`, `<nav>`, `<ul>`) needs none. Required states (`aria-expanded` on a `combobox`) come from the component's state.
- **list, listitem, definition-list, dlitem:** a `<ul>`/`<ol>` holds only `<li>` (and `script`/`template`); a `<dl>` only `<dt>`/`<dd>` groups.
- **td-headers-attr, th-has-data-cells:** layout tables become CSS grid; data tables keep `<th>` for real headers.
- **duplicate-id-aria:** ids referenced by `aria-labelledby`/`aria-describedby` are unique: `useId()` in components rendered more than once.
- **label-content-name-mismatch:** an `aria-label` contains the visible text ("Book now" visible → "Book now, Škoda Octavia").
- **valid-lang:** `lang` on a passage is a real tag (`de`, not `german`).
- **avoid-inline-spacing:** no `!important` on inline `letter-spacing`, `word-spacing` or `line-height`.

## Stacks
- **Next.js:** shared components from an accessible primitive library (Radix, React Aria, Headless UI) get these right; prefer them to hand-rolled ARIA.
- **Payload + Next:** rich-text serializers render lists and tables: fix them there once.
- **Astro / static:** the layout and components.

## Hand off only when
The markup comes from a third party's widget the repo can't change: name the vendor and the rule in the PR.

## Owning layer
- **ui:** the shared components and the primitives they wrap.
- **site:** page templates and the rich-text serializer.
- **toolkit (payload-www):** shared blocks; fix upstream.

## Forbidden shortcuts
- `aria-hidden` or `role="presentation"` on content to silence a rule.
- Removing the failing component from the checked pages, or excluding rules or pages.
- Swapping a semantic element for a `div` so the rule no longer applies.

## Don't
- Don't add ARIA roles to native elements that already have them.
