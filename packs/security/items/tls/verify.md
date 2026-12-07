## Accept only if
- [ ] A1 the fix lives in the owning layer: the CMS's public URL setting or media adapter, templates and `next.config.*` image config for mixed content; DNS, CAA records or the proxy's `certresolver` for the certificate
- [ ] A2 reuses the site's existing URL helper or media base URL if it exists, rather than a new rewrite
- [ ] A3 URLs come from their source of truth (the CMS's server URL, the media adapter's base URL, site config), not literals pasted in components
## Reject if
- [ ] R1 the home page's URLs fixed while inner templates still load `http://`
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 protocol-relative URLs, or `http://` replaced by string substitution in a component
- [ ] R6 `upgrade-insecure-requests` as the only change
- [ ] R7 a self-signed or private-CA certificate, or the check turned off
