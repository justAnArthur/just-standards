## Accept only if
- [ ] A1 the fix lives in DNS: the repo's DNS-as-code (Terraform, Cloudflare or Vercel domain config) or, without it, a hand-off naming the exact records
- [ ] A2 reuses the existing SPF and DMARC records, edited in place, rather than adding new ones beside them
- [ ] A3 the senders in SPF come from what the domain really sends with (MX, the services the repo and business context name), and the `rua` address from the business, not literals copied from an example
## Reject if
- [ ] R1 SPF ends in `?all`, `+all` or no `all`; or `~all` while DMARC doesn't enforce
- [ ] R2 the check is satisfied only for the checked domain: the record set on `www` or a subdomain while the domain itself stays open (a `newsletter` asset's sending subdomain is the domain itself)
- [ ] R3 a new record duplicates an existing one (two SPF or two DMARC records)
- [ ] R4 changes outside the item's scope (other DNS records, site code)
- [ ] R5 DMARC with `pct` under 100, `sp=none` or no `rua`
- [ ] R6 a sender that still sends dropped from SPF to stay under 10 lookups
