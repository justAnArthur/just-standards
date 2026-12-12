## Done when
The check passes: the host, or the domain above it, has CAA records with an `issue` for every CA that issues the site's certificates (the platform's and the CDN's included), and, optionally, an `iodef` to report refused requests to.

## Make what is missing
- Find who issues the certificates today: the certificate's issuer (`openssl s_client -connect <host>:443 -servername <host> </dev/null | openssl x509 -noout -issuer`) on every hostname the domain serves (www, the bare domain, mail and app subdomains), and the platform's docs for the CAs it may switch to.
- Publish one `issue` per CA at the domain's apex: `0 issue "letsencrypt.org"`, `0 issue "pki.goog"` (Google Trust Services), `0 issue "sectigo.com"`, `0 issue "digicert.com"`, `0 issue "amazon.com"`, as the platforms list them.
- A wildcard certificate needs `issuewild` for its CA too, or none, so `issue` applies.

## Stacks
- **Vercel:** Let's Encrypt (`letsencrypt.org`); check Vercel's docs for any other CA it lists.
- **Cloudflare proxied:** Universal SSL uses several CAs (Let's Encrypt, Google Trust Services, SSL.com); with CAA on the zone Cloudflare adds its own CAs' records, so add only the others.
- **Netlify, GitHub Pages:** Let's Encrypt.

## Hand off only when
The DNS zone is managed somewhere the worker has no access to: give the exact records.

## Owning layer
- **infra:** the domain's DNS zone. Nothing in the app changes.

## Forbidden shortcuts
- An `iodef` record alone.
- An `issue` for a CA the site doesn't use while the real one is missing: the next renewal fails.
- A CAA on the checked host only, while another hostname of the domain still allows every CA.

## Don't
- Don't publish `issue ";"` on the apex: it forbids every CA, the site's own included.
