## Done when
The check passes on the PR's preview: axe-core finds no serious or critical violation of `image-alt`, `input-image-alt`, `role-img-alt`, `svg-img-alt`, `object-alt` or `area-alt` on the home page and four pages spread across the sitemap. Every image, inline SVG with `role="img"`, image button and image map area has a text alternative or is marked decorative.

## Make what is missing
- Content images: alt text from the CMS (the image's own alt field, else the product's, car's or place's name).
- Decorative images (backgrounds, flourishes, an icon next to its own text): `alt=""`; for inline SVG, `aria-hidden="true"` on the SVG, which is not a control.
- `<svg role="img">`: a `<title>` as its first child, or `aria-label`.
- `<input type="image">` and `<area>`: `alt` saying what the button or region does.
- Then let `accessibility/alt-text` judge what the alt text says.
- A failure inside the cookie banner counts: the banner is part of the page while it shows (WCAG conformance requirement 2, full pages), and the check reads the page with it open. Fix it in the consent tool's own settings or template (its colours, its button and link labels), not around it.

## Stacks
- **Next.js:** `next/image` requires `alt`; pass the CMS field through rather than an empty string.
- **Payload + Next:** make the media collection's `alt` field required, with a migration filling existing rows from the file's title for a person to review.
- **Astro / static:** the components that render images.

## Hand off only when
An image's meaning can only come from someone who knows the business (a chart's figures, a team photo's names) and isn't in the CMS: list the images for a person.

## Owning layer
- **cms-content:** alt text stored with each image.
- **ui:** the image and icon components, which pass alt through and mark icons decorative.
- **toolkit (payload-www):** the shared media field.
- **consent:** the consent tool's settings and template, for a failure inside the cookie banner.

## Forbidden shortcuts
- `alt=""`, `role="presentation"` or `aria-hidden` on content images to silence axe.
- The file name, "image" or the same alt on every image.
- Removing images from the checked pages.
- Hiding the cookie banner from the checker, or closing it by script for the checker only.

## Don't
- Don't mark a linked image or an image button decorative: it then has no name.
