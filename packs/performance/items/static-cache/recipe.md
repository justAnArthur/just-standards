## Done when
The check passes on production: the home page's HTML, and every script and stylesheet of 1.4 KB or more it references, come compressed (br or gzip), and every hashed script, stylesheet, font and image it references (`/_next/static/`, `/_astro/`, `*-<hash>.js`) is served with `Cache-Control: public, max-age=31536000, immutable` (a `max-age` of a year: `immutable` holds only while the response is fresh, RFC 8246). Unhashed scripts and stylesheets are cached for a day or carry an `ETag` or `Last-Modified` so a returning visitor revalidates them instead of downloading them again.

## Make what is missing
- **Hosts that do it by default:** Vercel and Netlify already send `immutable` for `/_next/static` and compress HTML. If they don't here, something overrides them: a `headers()` rule in `next.config` with `source: '/(.*)'` that sets `Cache-Control` on everything, or a proxy (Cloudflare, nginx) in front. Scope the rule to HTML routes, or add an explicit rule for the hashed path.
- **Self-hosted Next (`next start`, Docker):** it sends `immutable` for `/_next/static`; compression is on unless `compress: false`. Behind nginx, turn on `gzip`/`brotli` for `text/html` and pass `Cache-Control` through.
- **Static hosts:** set the header for the build's asset folder (`_headers` file, S3/CloudFront metadata, nginx `location`).
- Files in `public/` aren't hashed: don't mark them immutable unless their names carry a hash.

## Stacks
- **Next.js:** `headers()` in `next.config`, never `Cache-Control` on `/(.*)`.
- **Astro:** `/_astro/*` with `immutable` in the host's headers file.

## Hand off only when
The CDN or proxy in front isn't configured from this repo (a dashboard only a person can reach): say which setting to change.

## Owning layer
- **infra:** the CDN and server's `Cache-Control`, `ETag` and compression (Vercel, Netlify, nginx).
- **site:** `next.config` `headers()` or the framework's build output, which fingerprints assets.
- Don't touch the HTML's own caching beyond compression, or the asset contents.

## Forbidden shortcuts
- `Cache-Control: immutable` on unhashed files (`/app.js`), which then never update.
- Hashing only the files the home page references.
- Moving scripts and styles inline into the HTML to have no assets to check.
- A `no-store` on assets "to be safe".
- `immutable` with a short `max-age`: it lasts only as long as the `max-age`.

## Don't
- Don't mark HTML or un-hashed files immutable: visitors would never see a new version.
