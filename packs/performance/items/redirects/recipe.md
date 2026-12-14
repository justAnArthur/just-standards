## Done when
The check passes on production: the home page's address, and the same address with `www.` added or taken away, each reach the page in at most one redirect, straight to the final URL (host, scheme, language and trailing slash at once).

## Make what is missing
- **Chains:** point each redirect at the final URL, not at the next step: `example.com` → `https://www.example.com/en/` in one hop, not via `https://www.example.com/` and `/en`.
- **Trailing slash:** link and redirect to the form the framework serves (`trailingSlash` in `next.config`), so no second hop adds or removes it.
- **Language:** a default language served at `/` needs no redirect; if the site redirects by `Accept-Language`, do it in the same hop as the host.
- **HTTP to HTTPS:** HSTS (and the preload list) lets browsers skip that hop.

## Stacks
- **Next.js:** `redirects()` in `next.config` and middleware: the host redirect at the platform (Vercel's domain settings), the locale in middleware, never one after the other.
- **Vercel:** set the bare domain to redirect to the primary domain in the project's Domains, with the path kept.
- **WordPress:** the Site Address (URL) setting and a redirect plugin's rules, so the host and slash redirects don't chain.

## Hand off only when
The redirect comes from a DNS provider's forwarding or a registrar's parking redirect that only a person can change: name the setting.

## Owning layer
- **infra:** the platform's or CDN's domain redirects.
- **site:** `next.config` redirects, middleware, trailing slash and locale routing.
- Don't change which URL is canonical (`seo/canonical-host`).

## Forbidden shortcuts
- Serving the same page on both hosts to avoid the redirect: that splits the site (`seo/canonical-host`).
- A client-side redirect (meta refresh or JavaScript) in place of an HTTP one: it is slower still.
- Fixing the chain from the checked address only, while the other host keeps it.

## Don't
- Don't drop the HTTP to HTTPS redirect.
