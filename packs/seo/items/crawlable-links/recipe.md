## Done when
The check passes on the PR's preview: every link on every crawled page is an `<a>` element whose `href` resolves to a web address (`/fleet`, `https://…`), as Google's link guidelines ask. An `onclick` beside a real `href` is fine.

## Make what is missing
- **`<a onclick="go('/x')">`, `<div onClick>`, `<span href>`:** render `<a href="/x">` and keep the handler for whatever else it does; in a framework, use its link component (Next's `<Link href>`, Astro's `<a href>`), which renders an `<a href>`.
- **`href="javascript:…"`, `href="javascript:void(0)"`:** a link gets the page's real URL; an element that only does something on the page is a `<button type="button">`.
- **A framework's own attribute (`routerLink`, `ng-href`) without `href`:** use the framework's version that renders `href` (Angular's `routerLink` on an `<a>` does).

## Stacks
- **Next.js:** `next/link`'s `<Link href>`; `router.push` only for navigation after an action, never for a menu or a card.
- **Payload + Next:** the shared link component of the site's blocks renders `<Link href>` from the CMS's link field (internal document or URL).
- **Astro / static:** plain `<a href>`.

## Hand off only when
Never.

## Owning layer
- **Site:** the link and card components (`components/**`), the navigation and the blocks that render CMS links.
- **Toolkit (payload-www):** the shared link component, when the site uses it: fix it there once.
- Don't touch: the CMS content.

## Forbidden shortcuts
- A hidden `<a href>` list of the same URLs (in a `noscript`, an off-screen div) while the visible links stay scripted.
- Turning the scripted links into `<button>`s that still navigate: a crawler follows those even less.
- `href="#"` with the real URL in a script.

## Don't
- Don't change where a link goes or what it says: only how it is marked up.
