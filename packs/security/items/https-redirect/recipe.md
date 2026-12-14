## Done when
The check passes on the production domain (previews are HTTPS-only by the platform, so this item isn't checked on them), and `http://<host>/` and `http://<www or bare twin>/` each answer a redirect whose `Location` is `https://` on the same host, the canonical redirect (bare to www, or the reverse) coming after it, on HTTPS. Any redirect status meets the check, as the Observatory scores them alike; a redirect this fix adds is permanent (`301` or `308`), which RFC 6797 §7.2 and OWASP ask for, and an existing `302` or `307` is named under "To improve".

## Make what is missing
- Find who answers port 80 for the domain: the platform (Vercel, Netlify, Cloudflare), a proxy (Traefik, nginx, Caddy), or a forgotten old server or parking page still named in DNS (`A`/`AAAA` records of the host and its twin).
- Turn on the platform's or proxy's HTTP-to-HTTPS redirect for every host it serves, before any other redirect, so `http://acme.com` goes to `https://acme.com` and only then to `https://www.acme.com`.
- A twin that points at an old server: point its DNS at the same platform, or remove the record if nobody uses it.

## Stacks
- **Vercel, Netlify, GitHub Pages, Cloudflare Pages:** redirect HTTP to HTTPS on every domain the project has; on Cloudflare in front of another host, "Always Use HTTPS".
- **Traefik / Dokploy:** an `entrypoints.web.http.redirections.entryPoint` to `websecure` with `scheme: https`, or a `redirectscheme` middleware on every router of port 80.
- **nginx:** a `server { listen 80; server_name …; return 301 https://$host$request_uri; }` for every name.
- **Caddy:** automatic for names with a certificate.

## Hand off only when
The DNS zone, the platform's domain settings or the proxy aren't reachable from the repo or the worker's access: give the exact setting or record.

## Owning layer
- **infra:** the platform's domain settings, the proxy's entrypoints, the DNS records of the host and its twin.
- **site:** only where the redirect lives in the repo (`vercel.json`, the proxy config committed beside the app).
- Don't touch pages, layouts or middleware to redirect from inside the app's HTML.

## Forbidden shortcuts
- A `200` page on http:// with a `<meta http-equiv="refresh">` or a script that moves to https.
- A redirect from http:// to another http:// page (a locale or `/home`) that then serves content over http.
- Fixing only the host the check names while the www or bare twin still serves http.
- Different behaviour for the checker's user agent.

## Don't
- Don't add HSTS `preload` here: a person's call (see `security/headers`).
- Don't redirect to a different domain first when the same host has HTTPS.
