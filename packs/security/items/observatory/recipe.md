## Done when
After the merge, the check passes on production: Observatory grades the host B+ or better (or a stricter grade set in `STANDARDS_OBSERVATORY_GRADE`), and the failing tests the evidence named now pass. Observatory scans only public hosts, so the PR's preview can't show it; check the headers on the preview with `curl -sI <preview-url>` instead. This item is a cross-check: the fixes belong to `security/headers`, `csp` and `cookie-flags`, whose recipes say how.

## Make what is missing
The evidence lists each failed test with its result code and what it costs (`X-Frame-Options: x-frame-options-not-implemented (-20)`). Fix the most expensive first; the meaning of each result code is in [tests and scoring](https://developer.mozilla.org/en-US/observatory/docs/tests_and_scoring).
- **`csp-*`:** see `security/csp` (a proposal for a person).
- **`x-frame-options-*`, `hsts-*`, `x-content-type-options-*`, `referrer-policy-*`:** see `security/headers`.
- **`cookies-*`:** see `security/cookie-flags`.
- **`redirection-*`:** `http://` goes to `https://` on the same host in its first hop.
- **`sri-*`, `corp-*`:** bonus points; needed only for A+.

## Stacks
- **Next.js:** `headers()` in `next.config.*` for static headers on `source: '/(.*)'`; a nonce-based CSP in `proxy.ts` / `middleware.ts`.
- **Vercel, any framework:** `headers` in `vercel.json` / `vercel.ts`.
- **Behind a proxy (Dokploy, Traefik, nginx):** in the proxy's config, when the app can't set them.

## Hand off only when
The headers can only be set in a proxy or CDN whose config is not in this repo and needs an account the worker doesn't have.

## Owning layer
- **site:** the headers block and the middleware, as in `security/headers` and `csp`.
- **infra:** the proxy or CDN that answers the public host, when it overrides the app's headers.
- Don't touch pages or CMS content to win points.

## Forbidden shortcuts
- Lowering `STANDARDS_OBSERVATORY_GRADE` (it can only raise the floor) or asking for a waiver instead of fixing the failed tests.
- Headers sent only to Observatory's scanner, or only on the host's root.
- `'unsafe-inline'` or `'unsafe-eval'` added to `script-src` to get any CSP in place.

## Don't
- Don't add `preload` to HSTS: that is a commitment to submit the domain, and a person's call.
- Don't break the pages to win points: a CSP that blocks the booking engine, analytics after consent, or the CMS's preview is worse than a C.
