## Done when
The check passes on the PR's preview: `/.well-known/security.txt` answers 200 as `text/plain`, with every `Contact:` a `mailto:` address, a `tel:` number or an `https:` URL someone reads, an `Expires:` date ahead but less than a year away, and, when it has a `Canonical:` (recommended, optional), the file's own URL among them (RFC 9116).

## Make what is missing
- Write the file:
  ```
  Contact: mailto:security@<domain>
  Expires: <ISO 8601 date, 11 months from today>T00:00:00.000Z
  Preferred-Languages: sk, en
  Canonical: https://<host>/.well-known/security.txt
  ```
- Use the contact the business context gives for security or IT; otherwise the site's general e-mail.
- Generate `Expires` and `Canonical` at request or build time (a route that adds 11 months to the build date and builds the URL from the site's configured URL) so it never goes stale and holds on every site of a shared repo.

## Stacks
- **Next.js:** `app/.well-known/security.txt/route.ts` returning `text/plain` with the computed date and the site's URL. In a repo with `[locale]` routing, make sure the middleware does not rewrite `/.well-known`.
- **Astro / static:** an endpoint `src/pages/.well-known/security.txt.ts`, or `public/.well-known/security.txt` renewed before it expires.

## Hand off only when
Never: the site's own e-mail is a valid contact.

## Owning layer
- **site:** the route or file in the site; in a multi-site repo, the shared toolkit (payload-www) route, with the contact and URL from each site's config.
- **cms-content:** the contact address, when the site keeps it in a CMS global.
- Don't touch other `.well-known` files.

## Forbidden shortcuts
- `Expires` years ahead (2099), or a static date nobody renews.
- A contact that is no address (`Contact: x`, a bare e-mail without `mailto:`, an `http:` URL).
- A `Canonical` copied from another site.
- Serving the site's HTML 404 page or a soft 200 there.

## Don't
- Don't invent a security mailbox the business doesn't have: use the address the business context or the site names.
