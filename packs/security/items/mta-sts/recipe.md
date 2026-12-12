## Done when
The check passes: `_mta-sts.<domain>` has one `v=STSv1; id=<id>` TXT record, and `https://mta-sts.<domain>/.well-known/mta-sts.txt` answers 200, `text/plain`, with no redirect and a trusted certificate:

```text
version: STSv1
mode: enforce
mx: <a pattern for every MX host>
max_age: 604800
```

and, to hear about failures, `_smtp._tls.<domain>` has `v=TLSRPTv1; rua=mailto:<an address someone reads>`.

## Make what is missing
- List the MX hosts (`dig +short MX <domain>`) and write an `mx:` line for each, or a `*.` pattern that covers them (a `*.` pattern matches one label only. Google Workspace: `mx: aspmx.l.google.com` and `mx: *.aspmx.l.google.com`; Microsoft 365: `mx: *.mail.protection.outlook.com`).
- Serve the file from a host named `mta-sts.<domain>` with its own certificate: a tiny static site on the same platform as the website (a Vercel or Netlify project, a GitHub Pages repo with a custom domain), or the mail provider's hosted MTA-STS if it offers one.
- Start with `mode: testing` and the TLS-RPT record for a week or two, read the reports, then switch to `enforce` and change the TXT record's `id`.
- Every change to the policy needs a new `id` in the TXT record, or senders keep the cached one.

## Stacks
- **Vercel / Netlify:** a static project with `public/.well-known/mta-sts.txt` and the `mta-sts` subdomain; set the `content-type` header to `text/plain` in `vercel.json` / `_headers`.
- **Cloudflare:** a Worker or Pages project on `mta-sts.<domain>`.

## Hand off only when
- The DNS zone or the mail provider's admin isn't reachable: give the exact records and file.
- Switching to `enforce` while TLS-RPT reports failures: a person decides after reading them.

## Owning layer
- **infra:** the DNS zone, the `mta-sts` host and its certificate. The website's own app isn't the place for it unless it already serves that subdomain.

## Forbidden shortcuts
- `mode: testing` left in place and reported as done.
- `mx: *` or a pattern copied from a template that doesn't match the domain's real MX hosts.
- Serving the policy through a redirect (senders don't follow it) or as HTML.

## Don't
- Don't switch an existing policy to `enforce` without checking that every MX host offers STARTTLS with a valid certificate: mail to a host that doesn't would bounce.
