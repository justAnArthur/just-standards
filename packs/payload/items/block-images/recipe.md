## Done when
Adding a block in the admin shows a picture of each block this site defines, and each picture is that block as it
renders on the site.

## Make what is missing
- A screenshot of each block as the site renders it (a desktop crop, about 480×320, WebP), in `public/blocks/`.
- `imageURL` and `imageAltText` on each Block; in a block factory, `imageURL: \`/blocks/${slug}.webp\``, one file per slug.
- Keep them current: a block whose look changes gets a new screenshot in the same PR.

## Hand off only when
The block doesn't render yet (a block in progress with no frontend component).

## Owning layer
- **Payload + Next site:** `imageURL` on the Block configs this repo defines, and the pictures in its `public/`.
- **Toolkit (payload-www):** blocks the toolkit ships carry the toolkit's pictures; fix those in the toolkit.

## Forbidden shortcuts
- One placeholder picture for every block, or a picture of a different block.
- An `imageURL` that points at a file the site doesn't serve.
- A generic icon or logo instead of the block as it looks.

## Don't
- Don't hotlink pictures from another site: they break when it changes.
