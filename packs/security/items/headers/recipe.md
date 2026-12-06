## Done when
The check passes on the PR's preview, and every response (pages, inner pages, the not-found page) carries:
- `Strict-Transport-Security: max-age=63072000; includeSubDomains` (at least a year, subdomains included);
- `X-Content-Type-Options: nosniff`;
- `Content-Security-Policy: frame-ancestors 'self'` (or `'none'`, or the business's own origins that embed it) and `X-Frame-Options: SAMEORIGIN` for older browsers;
- `Referrer-Policy: strict-origin-when-cross-origin` (or `same-origin`, `strict-origin`, `no-referrer`);
- a `Permissions-Policy` that names `camera`, `microphone` and `geolocation`, each `()` or limited to `self` and named origins, and turns off what else the site doesn't use: `camera=(), microphone=(), geolocation=(), payment=(), usb=()`;
- no `X-Powered-By`, `X-Generator` or `X-AspNet-Version`, a `Server` without a version, and no `<meta name="generator">` with a version.

## Make what is missing
- **One block for all of them.** Set the headers in the one place every response passes through, for every path (`source: '/(.*)'`), not per page or per route.
- **Framing:** check whether anything frames the site on purpose: a partner portal, a booking widget embedded elsewhere, the CMS's live preview. Name those origins in `frame-ancestors`; `X-Frame-Options` can't list origins, so leave it off when there are any. When the site already sends a CSP, add `frame-ancestors` to that header rather than sending a second policy.
- **Permissions:** read the code for what it uses: `navigator.geolocation` (a "nearest branch" button), a payment request, an embedded map or video that needs `fullscreen`. Allow those for `self` (and the embed's origin); turn the rest off with `()`.
- **Banners:** turn them off where they are produced (the framework's option, the server's config), and drop the version from a generator meta the CMS or theme prints.
- **Error pages:** a not-found answer often comes from another layer (the platform's 404, a proxy). Check that it carries the headers too.

## Stacks
- **Next.js on Vercel or self-hosted:** `headers()` in `next.config.*`, for `source: '/(.*)'`, and `poweredByHeader: false`. Payload adds `Payload` to Next's `X-Powered-By`; the same option removes both. With a nonce CSP in `middleware.ts`/`proxy.ts`, add `frame-ancestors` there.
- **Vercel, any framework:** `headers` in `vercel.json` or `vercel.ts`.
- **Behind a proxy (Dokploy, Traefik, nginx):** in the proxy's config, when the app can't set them; nginx `server_tokens off;`, Apache `ServerTokens Prod` and `ServerSignature Off`, PHP `expose_php = Off`, Express `app.disable('x-powered-by')`.
- **Astro / static:** the host's headers file (`vercel.json`, `_headers`); `<meta>` can't set `frame-ancestors` or HSTS.
- **GitHub Pages:** headers can't be set; HSTS comes from github.io itself. Say so in the PR and suggest a waiver instead of changing hosting.

## Hand off only when
The headers can only be set in a proxy or CDN whose config is not in this repo and needs an account the worker doesn't have: give the exact headers.

## Owning layer
- **Next.js / Payload + Next:** the site's `next.config.*` `headers()` (or the existing middleware/proxy that already sets headers). In a repo that serves several sites from a shared toolkit (payload-www), the toolkit's shared config, once for all sites.
- **Static hosts:** the host's headers file in the repo.
- **infra:** a proxy or CDN outside the repo; then the run files a proposal with the exact headers.
- Don't touch page components, layouts or the CMS content for this: headers aren't set per page.

## Forbidden shortcuts
- Headers set on `/` only (a `source: '/'` rule, a home-page route handler, a middleware matcher that skips inner pages or the not-found page).
- `max-age` under 31536000, or HSTS without `includeSubDomains`.
- A `Permissions-Policy` that names only a harmless feature (`fullscreen=(self)`) or allows `camera=*`.
- `X-Frame-Options: ALLOW-FROM`, or `frame-ancestors` in a `<meta>` CSP: browsers ignore both.
- `Referrer-Policy: unsafe-url` or `no-referrer-when-downgrade`, or a safe one followed by one of them in the same list.
- A fake `Server` or `X-Powered-By` value instead of removing it; stripping `X-Powered-By` while `Server` keeps its version.
- Different headers per user agent.

## Don't
- Don't add a full Content-Security-Policy in this change: `csp` is its own item and needs its own testing.
- Don't add `preload` to HSTS: that is a commitment to submit the domain, and a person's call.
- Don't turn off a feature the site uses (geolocation for the branch finder, fullscreen for a video): load those pages on the preview.
- Don't pick `no-referrer` if the analytics or the booking partner needs the origin to attribute visits.
