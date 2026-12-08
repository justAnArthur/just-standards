## Done when
The check passes on the PR's branch: no component writes `<head>`, `next/head`, `<meta name|property>`, a `<link rel="canonical|icon|alternate">` or a page `<title>` by hand, every root layout (one rendering `<html>`, or the topmost layout of a route tree that gets its `<html>` from an imported layout or factory) exports `metadata` or `generateMetadata` with a real title and description (a layout that only renders an imported layout, like Payload's admin, may leave it to every page under it), and the served HTML carries the same title, description and tags as before.

## Make what is missing
- **Static tags in the root layout:** move them into `export const metadata: Metadata = { title: { default, template }, description, openGraph, twitter, robots, icons, alternates }`. `metadataBase` makes relative image URLs absolute.
- **Per page:** `export async function generateMetadata({ params })` reading the same data the page reads (the call is deduplicated).
- **`<meta name="viewport">` and `theme-color`:** `export const viewport: Viewport`.
- **Verification tags** (Google, Bing): `metadata.verification`.
- **Scripts in `<head>`:** `next/script` with the right `strategy`, in the layout's body.
- **JSON-LD** stays a `<script type="application/ld+json">` in the page: that one is right by hand.

## Stacks
- **Next 15–16:** a page's `openGraph` replaces the layout's whole object: repeat the layout's `images` (and `videos`) on pages that set their own.
- **Payload + Next (payload-www):** `createRootLayoutExports` renders `<html>`; the site's layout still exports its own `metadata`. Payload's admin layout (`RootLayout` from `@payloadcms/next/layouts`) leaves metadata to its page's `generateMetadata`.
- **Payload + Next:** read the SEO fields (the plugin's `meta` group) in `generateMetadata`, with the site settings global as the fallback.
- **Pages router** (`pages/`): `next/head` is its API; the check only reads `app/`.

## Hand off only when
Never: everything needed is in the repo.

## Owning layer
- **Next.js site:** the root layout's `metadata` / `generateMetadata` and each page's `generateMetadata`.
- **Payload + Next (payload-www):** a shared metadata helper (`siteMetadata()`, the SEO plugin's fields) lives in the toolkit; call it, don't copy it.
- **CMS content:** the title and description values come from the CMS's SEO fields or site settings.

## Forbidden shortcuts
- An empty `export const metadata = {}`, or a title or description of blanks, to satisfy "exports metadata".
- `generateMetadata` returning `{}`.
- Moving the hand-written `<title>`, `<meta>` or `<link rel=canonical>` out of `app/` into a shared component.
- A `<head>` kept in the root layout "for one tag".

## Don't
- Don't keep a `<head>` in the root layout "for one tag": Next renders its own and merges.
- Don't drop a tag while moving it: diff the served HTML's `<head>` before and after.
