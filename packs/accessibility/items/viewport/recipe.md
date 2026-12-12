## Done when
The check passes on the PR's preview: every page, as a phone gets it, carries `<meta name="viewport" content="width=device-width, initial-scale=1">`, without `user-scalable=no`, without a `maximum-scale` below 2 and without an `initial-scale` under 1, so the layout fits a phone and visitors can pinch to zoom.

## Make what is missing
When zoom was turned off to stop iOS zooming into form fields, fix the cause instead: inputs with a font size of at least 16 px don't trigger it.

## Stacks
- **Next.js:** Next adds `width=device-width, initial-scale=1` itself; remove any `viewport` export (or `<meta name="viewport">` in a layout or page) that sets `maximumScale: 1` or `userScalable: false`.
- **Astro / static:** the tag in the layout's `<head>`, once.

## Hand off only when
Never.

## Owning layer
- **site:** the root layout's `viewport` export or `<head>`; one tag for every route.
- **toolkit (payload-www):** when the shared toolkit's layout or a page template sets `viewport`, fix it there once.
- **ui:** the form components' font size (16 px), when zoom was turned off for them; not the viewport tag itself.
- Don't touch CSS breakpoints or the design of pages for this item.

## Forbidden shortcuts
- A second viewport tag added beside the one that turns zoom off.
- A correct tag on the home page while a page template (booking, checkout) keeps `user-scalable=no`.
- `maximum-scale=1` kept "for the form" with a comment.
- `width=device-width` with a bogus extra directive (`initial-scale=0.1`).

## Don't
- Don't keep `maximum-scale=1` for a form: set the inputs' font size to 16 px.
