## Done when
The check passes on production: the site's registrable domain is registered for at least 60 more days, as its registry states it (RDAP, or WHOIS where the registry runs no RDAP, as SK-NIC for `.sk`), and auto-renewal is on at the registrar. A site on a platform's subdomain (`*.vercel.app`, `*.github.io`) is not applicable: the business registers no domain for it.

## Make what is missing
Nothing in the repo changes this. Name the domain, its registrar (from the RDAP or WHOIS answer) and the expiry date in the proposal.

## Hand off only when
Always: renewing a domain needs the registrar account and a payment. Give the domain, the registrar and the date, and ask for auto-renewal to be turned on.

## Owning layer
- **person:** the domain's owner renews it, or turns on auto-renewal, in the registrar's account. The worker files a proposal; it never edits a repo for this item.
- Not the site, the DNS records or the hosting: none of them extends a registration.

## Forbidden shortcuts
- Moving the site to a platform subdomain (`*.vercel.app`) to make the item not applicable.
- Pointing the asset's URL at another, longer-registered domain than the one visitors use.
- Treating a registrar's or reseller's later date, or a renewal invoice, as the registry's expiry.

## Don't
- Don't open a PR for this item.
