## Done when
The check passes on the PR's preview: on a phone, on the home page and two pages from the sitemap, scrolled to the end, every image in the page's flow (not `position: absolute` or `fixed`) has its box known before it loads: `width` and `height` attributes, or CSS that sets both dimensions, or one dimension and an `aspect-ratio`. Small icons count too: web.dev says to always size images and names no size below which it doesn't matter.

## Make what is missing
- **Attributes:** give each `<img>` the `width` and `height` of its source (`<img src="car.webp" width="1200" height="800">`) and keep `height: auto` in CSS, so it scales and the browser still knows the ratio.
- **Images from the CMS:** the media collection knows each upload's size: pass it through to the image component.
- **Responsive images:** every `srcset` candidate has the same ratio, so one `width`/`height` pair fits all.
- **Unknown sizes** (user content, embeds): a wrapper with `aspect-ratio` and the image filling it.

## Stacks
- **Next.js:** `next/image` requires `width` and `height` (or `fill` inside a sized parent); a plain `<img>` in a component doesn't.
- **Payload + Next:** the media document's `width` and `height` into `next/image`.
- **Astro:** `<Image>` sets them from the imported file.
- **WordPress:** core adds them to images in content; theme templates and page builders often drop them.

## Hand off only when
The images come from a third party's embed (a review widget) the repo can't change: name it in the PR.

## Owning layer
- **site:** templates and components that render `<img>`.
- **ui:** the shared image component.
- **cms-content:** images pasted into rich text without sizes, when the editor can't add them.
- Don't change what the images show.

## Forbidden shortcuts
- `position: absolute` on images to take them out of the check, when they then overlap the content.
- Fixed pixel sizes that distort the image or break the layout on other screens.
- Fixing only the home page while templates keep unsized images.
- Removing images.

## Don't
- Don't add sizes that don't match the source's ratio: the image is stretched.
