## Accept only if
- [ ] A1 the redirect lives in the layer that answers port 80: the platform's domain settings, the proxy's entrypoints or server blocks, or the host's redirect config in the repo
- [ ] A2 it covers every name the site answers on (the host and its www or bare twin), reusing the existing redirect setup rather than adding a second one
- [ ] A3 the redirect is a 301 or 308 to `https://` on the same host, before any canonical-host redirect
## Reject if
- [ ] R1 a 200 page with a meta refresh or a script instead of a redirect status
- [ ] R2 the check is satisfied only for the checked host / UA: the twin still serves http, or the redirect depends on the user agent
- [ ] R3 a new redirect layer duplicates an existing one (an app middleware beside the proxy's rule)
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 an http:// hop that serves content before HTTPS
