## Done when
The check passes on the PR's preview: on a phone, scrolling the home page, every content image (100×100 CSS px or larger) is served as AVIF or WebP (or SVG), and none is delivered at more than twice the device pixels it is shown at in both dimensions. On the home page and three pages from the sitemap, every content image is AVIF or WebP by its bytes, not only its name or content type.

## Make what is missing
- **JPEG/PNG served as is:** send images through the framework's optimizer, which negotiates AVIF/WebP from the `Accept` header: `next/image` (with `images.formats: ['image/avif', 'image/webp']` in `next.config`), Astro's `<Image>`/`<Picture>`. For images from the CMS, allow its host in `images.remotePatterns`.
- **Oversized:** give the image the `sizes` it really takes (`sizes="(max-width: 768px) 100vw, 50vw"`), so the browser picks a smaller candidate; a fixed-size thumbnail gets `width`/`height` that match.
- **CSS backgrounds** aren't checked, but the same holds: use `image-set()` with AVIF/WebP.
- **Source files:** keep originals in the CMS or `public/`; the optimizer makes the variants. Don't hand-export a WebP for every size.

## Stacks
- **Next.js:** `next/image` everywhere (`nextjs/next-image`); on a static export, a loader that points at an image CDN.
- **Payload + Next:** Payload's `imageSizes` on the media collection with `formatOptions: { format: 'webp' }`, and `next/image` on the front end.
- **Astro:** `astro:assets`, `<Picture formats={['avif', 'webp']}>`.

## Hand off only when
The images come from a third party (the booking engine's car photos) whose URLs the repo can't change and can't proxy: name the host in the PR.

## Owning layer
- **site:** the image component and its sizes (`next/image` with `sizes`, Astro's `<Image>`), and the formats the optimizer serves.
- **toolkit (payload-www):** the media collection's image sizes and the shared image component.
- **cms-content:** a huge original uploaded where a smaller one would do, re-uploaded.
- **infra:** the image CDN's format negotiation.
- Don't change what the images show, or drop images from pages.

## Forbidden shortcuts
- A PNG or JPEG renamed `.webp` or served with an `image/webp` content type.
- Shrinking the image's CSS box below 100×100 so it isn't a content image.
- Converting only the home page's images while templates (fleet, locations, posts) keep JPEG and PNG.
- Background images in CSS to keep them out of `<img>`.

## Don't
- Don't convert PNG logos and icons that are small: they aren't content images; SVG is better.
- Don't drop image quality below what the brand's photos need (`quality` 75–80 is the usual).
