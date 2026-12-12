## Done when
The check passes on the PR's preview, and every page (inner pages and the not-found page included) carries:
- a `Strict-Transport-Security` (set by `security/headers`) with `includeSubDomains`;
- no `Referrer-Policy` at all (browsers then use `strict-origin-when-cross-origin`), or one of `strict-origin-when-cross-origin`, `same-origin`, `strict-origin`, `no-referrer`;
- a `Permissions-Policy` that names `camera`, `microphone` and `geolocation`, each `()` or limited to `self` and named origins, and turns off what else the site doesn't use: `camera=(), microphone=(), geolocation=(), payment=(), usb=()`;

and no response names its software version: no `X-Powered-By`, `X-Generator` or `X-AspNet-Version`, a `Server` without a version, no `<meta name="generator">` with a version.

## Make what is missing
- **The same block as `security/headers`.** Set these where the other security headers are set, for every path (`source: '/(.*)'`).
- **HSTS includeSubDomains:** list the domain's subdomains (DNS zone, the host's domain settings) and confirm each answers over HTTPS before adding `includeSubDomains`; one that doesn't is fixed first or named in the PR, and the owner decides.
- **Permissions:** read the code for what it uses: `navigator.geolocation` (a "nearest branch" button), a payment request, an embedded map or video that needs `fullscreen`. Allow those for `self` (and the embed's origin); turn the rest off with `()`.
- **Banners:** turn them off where they are produced (the framework's option, the server's config), and drop the version from a generator meta the CMS or theme prints.

## Stacks
- **Next.js:** `headers()` in `next.config.*`, and `poweredByHeader: false`. Payload adds `Payload` to Next's `X-Powered-By`; the same option removes both.
- **Behind a proxy:** nginx `server_tokens off;`, Apache `ServerTokens Prod` and `ServerSignature Off`, PHP `expose_php = Off`, Express `app.disable('x-powered-by')`.
- **WordPress:** `remove_action('wp_head', 'wp_generator')`, and the theme's or plugin's own generator tags.
- **Static hosts:** the host's headers file (`vercel.json`, `_headers`).

## Hand off only when
The headers can only be set in a proxy or CDN whose config is not in this repo and needs an account the worker doesn't have: give the exact headers.

## Owning layer
- **site:** the headers block that `security/headers` uses (`next.config.*`, middleware/proxy, the host's headers file); the framework option for `X-Powered-By`; the theme or CMS setting for a generator meta.
- **infra:** a proxy's `Server` banner when the proxy config isn't in the repo; then a proposal with the exact setting.
- Don't touch page components to set headers.

## Forbidden shortcuts
- `includeSubDomains` added without checking every subdomain answers over HTTPS: a subdomain that serves only http goes dark for a year.
- A `Permissions-Policy` that names only a harmless feature (`fullscreen=(self)`) or allows `camera=*`.
- `Referrer-Policy: unsafe-url` or `no-referrer-when-downgrade`, or a safe one followed by one of them in the same list.
- A fake `Server` or `X-Powered-By` value instead of removing it; stripping `X-Powered-By` while `Server` keeps its version.
- The policies set on `/` only, or per user agent.

## Don't
- Don't turn off a feature the site uses (geolocation for the branch finder, fullscreen for a video): load those pages on the preview.
- Don't pick `no-referrer` if the analytics or the booking partner needs the origin to attribute visits.
