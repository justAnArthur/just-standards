## Done when
The check passes on the PR's preview, and every cookie the site sets over HTTP (on any page of the crawl sample, on a redirect hop such as a locale redirect from `/`, and on the login pages) has `Secure` and a `SameSite` (`Lax` unless it must travel on cross-site requests, then `None; Secure`); every session, login or token cookie (by its name or because its value is a token) also has `HttpOnly` and `SameSite=Lax` or `Strict`; a `__Host-` cookie has `Path=/` and no `Domain`. Cookies a script sets after the consent banner is accepted are not read by this check (they need a browser); hold them to the same rules where the site's own code sets them.

## Make what is missing
Find where each cookie the evidence names is set: the i18n middleware (`NEXT_LOCALE`), the auth library, the CMS, an A/B test, a redirect in the proxy. Set the flags there, through the library's own cookie options, so every place that sets it gets them.

## Stacks
- **Next.js:** `response.cookies.set(name, value, { secure: true, sameSite: 'lax', httpOnly: true, path: '/' })` in middleware or route handlers; `cookies().set(...)` in server actions. `next-intl`'s locale cookie takes `localeCookie: { secure: true, sameSite: 'lax' }` in `defineRouting`.
- **Payload:** `auth.cookies` on the users collection (`secure: true`, `sameSite: 'Lax'`); Payload's token cookie is HttpOnly by default.
- **Astro:** `Astro.cookies.set(name, value, { secure: true, sameSite: 'lax', httpOnly: true })`.

## Hand off only when
The cookie is set by a third party the site embeds (a chat widget, a booking iframe on another domain): name it; it is the vendor's to fix.

## Owning layer
- **site:** the code that sets the cookie (middleware, auth config, route handler); in a multi-site repo, the shared toolkit (payload-www) when the cookie comes from there.
- **cms-content / ui:** never; a component doesn't own a cookie's flags.
- **infra:** a proxy that adds a cookie (sticky sessions, a load balancer): give the exact config.
- Don't rewrite Set-Cookie headers in a proxy to cover for the app setting them wrong.

## Forbidden shortcuts
- Flags added only on the home page's cookie while inner pages, the login page or a redirect hop still set the cookie without them.
- Renaming a session cookie so no session-like name matches, instead of making it HttpOnly.
- Moving the cookie from a `Set-Cookie` header into `document.cookie` so the HTTP check stops seeing it.
- `SameSite=None` on a session cookie.
- `Secure` set only behind a production-only env check that previews miss (previews are HTTPS too).

## Don't
- Don't make a cookie HttpOnly that client code reads on purpose (a theme or consent cookie read by script): Secure and SameSite are enough there.
