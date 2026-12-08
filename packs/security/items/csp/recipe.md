## Done when
The check passes on the PR's preview, and every page is sent with an enforced `Content-Security-Policy` whose `script-src` (or `default-src`) allows only the site's own and listed origins, or nonce- or hash-marked scripts, with no `'unsafe-inline'` unless a nonce or hash is there too, and no `*`, `https:` or `data:` script source; with `object-src 'none'` (or `default-src 'none'`) and a `base-uri` (`'self'` or `'none'`). With a nonce, it is new on every response. With a nonce or hashes, every inline `<script>` in the served HTML carries the nonce or has its hash listed (and under `'strict-dynamic'` every external one carries the nonce): a page prerendered at build can't carry a per-request nonce, and the policy then blocks the site's own code. Every page still works: the booking flow, analytics after consent, embedded maps and the CMS preview load without CSP errors in the console.

`fix: propose`: a CSP is a judgment about what the site may load. The run writes a proposal (the policy, what it allows and why, the pages tested, the routes that must become dynamic for a nonce) for a person to approve.

## Make what is missing
- **List what the pages load.** Open the home, booking, fleet and contact pages with Playwright and collect the script, style, image, font, frame and connect origins (or ship the policy as `Content-Security-Policy-Report-Only` first, with the same value, and read the console). The policy is built from that list, nothing guessed.
- **Inline scripts:** move them into files, mark them with a per-request nonce, or list the `'sha256-…'` hash of a fixed one (nonce and hashes may stand side by side). Framework runtimes (Next.js) add the nonce to their own scripts when the policy is set in middleware; an inline script React writes without it gets a hash.
- **Start from this shape** and add the origins found: `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' <APIs>; frame-src <embeds>; frame-ancestors 'self'; base-uri 'self'; form-action 'self' <booking host>; object-src 'none'`. `'unsafe-inline'` in `style-src` is acceptable; in `script-src` only beside a nonce or hash, where browsers since CSP2 ignore it and only CSP1 browsers fall back to it, never alone.
- **Report-Only alone fails.** If the site already sends one, switch it to the enforcing header once its reports are clean.

## Stacks
- **Next.js (App Router):** a nonce per request in `middleware.ts`/`proxy.ts`: generate it with `crypto.randomUUID()` (base64), set `Content-Security-Policy` on the response and `x-nonce` on the request; Next applies it to its own scripts, and `next/script` and inline JSON-LD read it from `headers()`. Pages with a nonce render dynamically; under `cacheComponents`, read `headers()` only inside the `<Suspense>` parts that need it. A page Next prerenders (static, or a cached shell) ships its scripts without the nonce and breaks under the policy: either render those routes per request, use hashes, or ask for a waiver on this item and keep the other directives enforced. Without inline scripts, a static header in `next.config` `headers()` is enough.
- **Payload + Next:** the admin (`/admin`) needs its own, looser policy (`'unsafe-eval'` in dev only); scope the strict one with the middleware `matcher` to the public routes.
- **Astro:** `experimental.csp` (Astro 5.9+) hashes inline scripts at build time; otherwise the header in the host's config (`vercel.json`, `_headers` on Netlify/Cloudflare) or the server adapter's middleware.

## Hand off only when
- A third-party script the business requires (a booking widget, a payment page) can't work under any policy without `'unsafe-inline'` or `'unsafe-eval'` in `script-src`: name it, and ask for a waiver on this item rather than weakening the policy for everything.
- Always for the approval itself: the proposal goes to a person before any code.

## Owning layer
- **Next.js / Payload + Next:** the site's middleware/proxy (nonce) or `next.config.*` `headers()` (static policy); in a multi-site repo, the shared toolkit (payload-www) that builds the policy, with per-site origins from site config.
- **Astro / static:** the Astro config or the host's headers file.
- **ui / cms-content:** only to move an inline script into a file or give it the nonce; never to loosen the policy around a component.
- Don't touch third-party embeds' code; list their origins.

## Forbidden shortcuts
- `script-src 'self'` alone, with `object-src` or `base-uri` missing.
- `'strict-dynamic'` with `https:` or `*` and no nonce or hash, so older browsers load anything.
- `'unsafe-inline'` or `https:` in `script-src` without a nonce or hash.
- A nonce that is a constant, the build ID, or anything repeated across responses.
- A policy set on the home page only, or only as `Content-Security-Policy-Report-Only`.
- A second weak policy beside a strict one to "fix" breakage (policies stack, but the strict one then still blocks, or the strict one is removed later).

## Don't
- Don't ship an enforcing policy without loading the main flows once: a blocked booking script loses money. Test them on the preview.
- Don't put `frame-ancestors` in a `<meta>` policy: browsers ignore it there (`headers` checks framing).
