## Done when
The check passes on the PR's preview: axe-core finds no violation of `scrollable-region-focusable`, `frame-focusable-content`, `aria-hidden-focus`, `nested-interactive`, `server-side-image-map` or `bypass` on the home page and four pages spread across the sitemap. A keyboard visitor can scroll every scrolling box, reach into every frame, never lands on something a screen reader can't see, and can jump past the header (a `<main>` landmark, a heading or a skip link).

## Make what is missing
- A scrolling box with no focusable content (a long table, a terms box): `tabindex="0"`, a `role="region"` and an `aria-label`, so it can be focused and scrolled with arrow keys.
- A frame with focusable content: never `tabindex="-1"` on the `<iframe>`.
- `aria-hidden="true"` over something focusable (an off-canvas menu, a carousel's hidden slides): make it `inert` too, or remove the `aria-hidden`.
- A link or button inside another (a card that is a link holding a button): one control, or the card's link stretched with CSS around a separate button.
- `bypass`: a `<main>` element around the content (the skip link, `accessibility/skip-link`, goes further).

## Stacks
- **Next.js:** off-canvas menus and carousels from a primitive library set `inert` on hidden panels; hand-rolled ones need it added.
- **Payload + Next / Astro / static:** the layout gets `<main>`; the card and carousel components the rest.

## Hand off only when
The frame or widget is a third party's the repo can't change: name the vendor and the rule in the PR.

## Owning layer
- **ui:** carousels, menus, cards and scroll containers.
- **site:** the layout's landmarks.

## Forbidden shortcuts
- `tabindex="-1"` on everything inside a hidden panel instead of `inert` while it stays visible to the keyboard when shown.
- Removing the scrolling box or the frame from the checked pages.
- An empty `<main>` beside the real content.

## Don't
- Don't give positive `tabindex` values; don't hide focusable content with `aria-hidden` alone.
