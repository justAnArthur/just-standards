## Done when
The check passes on the PR's preview, and every image on the crawled pages (`img`, `picture` sources and inline background images) loads: it answers 200 with the bytes of a real picture (decoded, larger than a placeholder pixel), on the preview and in production.

## Make what is missing
- For each broken URL in the evidence, find where the page gets it: a CMS media field, a hard-coded path, a `srcset` built from a list of widths.
- **A missing file:** restore it from the repo's history or the CMS's media library. When it is gone everywhere, use another image the repo or the CMS already has for the same thing (the same car, the same location); never a stock photo from outside.
- **A CMS URL that points at the wrong host** (an old CMS domain, `localhost`, `http://`): fix the CMS's public URL setting or the loader, not each URL.
- **An image answered as HTML:** the path falls through to the site's 404 or a login page; fix the path or the route.
- **`next/image` answers 400 or 404:** the source's host is missing from `images.remotePatterns`, or the file is above the size limit.

## Stacks
- **Next.js:** `images.remotePatterns` in `next.config.*` for every CMS host, including the one previews use.
- **Payload:** the media collection's `staticURL`/`serverURL`, and the storage adapter's public URL.
- **Strapi:** the `url` in `config/server` and the upload provider's base URL.
- **Astro / static:** files under `public/` or imported from `src/assets`.

## Hand off only when
The original image exists only in a store the worker can't reach (a CMS media library behind credentials it doesn't have): name the files.

## Don't
- Don't hide broken images with CSS or by removing the `img` from the page: fix the source.
- Don't swap in images from elsewhere on the web.

## Owning layer
- **Site:** the component or loader that builds the image URL (`next.config` `images.remotePatterns`, a CMS URL helper), and files under `public/`.
- **Toolkit (payload-www):** the media collection's URL fields and the storage adapter, when the site takes them from there; fix it there once, not in each site.
- **CMS content:** a media entry whose file is missing or a placeholder: re-upload the real picture to the same entry.
- Don't touch the UI library's image component to hide errors, nor the infrastructure's caching to mask a 404.

## Forbidden shortcuts
- A 1×1 or 2×2 image, a transparent GIF or a blank SVG in place of the missing picture.
- An HTML page, a JSON error or a redirect to the home page served under an image URL with an image content type.
- Removing the `img` or hiding it with CSS (`display:none`, `width="1" height="1"`) so the check doesn't fetch it.
- The same generic image for every car, location or product whose own picture is missing.
- A stock or hotlinked image from another site.
