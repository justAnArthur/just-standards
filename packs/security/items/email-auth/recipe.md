## Done when
The check passes: the domain (the site's host without `www.`; on a `newsletter` asset, the host of its URL: the domain its mail is sent from, which needs an SPF record of its own even as a subdomain) has exactly one SPF record that lists every real sender and ends in `-all` (or `~all` while DMARC enforces), costing at most 10 DNS lookups with its includes and redirects followed; and `_dmarc.<domain>` has one DMARC record with `p=quarantine` or `p=reject`, and, so someone sees who sends as the domain, a `rua=mailto:` address someone reads (the check names a missing one under "to improve", and a worker's fix adds it). An `sp=none` on the domain and a `pct` under 100 are named under "to improve" too: both tags are optional (RFC 7489 §6.3); a fix sets `sp` to `quarantine` or `reject` only once the subdomains' senders are known, and raises `pct` to 100 once the reports show no legitimate mail failing. DKIM is set up for every service that sends as the domain (the check can't read DKIM without the selector; say which you verified).

## Make what is missing
These are DNS records, not code. In the PR or the run's summary, write the exact records to add, built from what the domain sends with today:
- **SPF:** one record listing every sender (`include:_spf.google.com`, `include:spf.brevo.com`, the booking engine's servers…), ending in `-all` or `~all`. Find the senders in the existing SPF, the MX records, and the services the repo and business context name (newsletter, booking confirmations, contact form). Over 10 lookups: replace `a`, `mx` and `ptr` with the `ip4:`/`ip6:` ranges they stand for, and drop includes of services that no longer send.
- **DMARC:** `v=DMARC1; p=quarantine; rua=mailto:<reports address>` once SPF and DKIM pass for every sender; with `p=none` already in place and clean reports, move it to `quarantine`. The reports address is a mailbox the business reads, or a DMARC report service it uses.
- If the repo manages DNS as code (Terraform, `vercel.json` domains, Cloudflare config), make the change there.

## Hand off only when
DNS is managed outside the repo: a person adds the records at the DNS provider. Hand over the exact records.

## Owning layer
- **infra:** the DNS zone, through DNS-as-code in the repo when there is one, else a person at the DNS provider.
- **person:** who decides which services may send as the domain, and who reads the DMARC reports.
- Don't touch the site's code: nothing in the pages changes mail authentication.

## Forbidden shortcuts
- `?all` or `+all`, or no `all` at all.
- `~all` while DMARC is `p=none`.
- A DMARC with `pct` under 100, `sp=none`, or no `rua`.
- A second SPF record beside the first instead of merging them.
- Flattening to stay under 10 lookups by dropping a sender that still sends (its mail then fails).

## Don't
- Don't jump to `p=reject` before every legitimate sender passes; booking confirmations would bounce.
