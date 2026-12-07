## Accept only if
- [ ] A1 the fix lives in the one place every response passes through: `next.config.*` `headers()` with `source: '/(.*)'`, the existing `middleware.ts`/`proxy.ts`, `vercel.json`/`vercel.ts`, the host's `_headers`, or the shared toolkit config in a multi-site repo
- [ ] A2 reuses the existing headers block or security-headers helper if there is one, adding to it rather than beside it
- [ ] A3 origins in `frame-ancestors` and the features allowed in `Permissions-Policy` come from what the code uses (embeds, geolocation, payment), named in the PR, not copied from a template
## Reject if
- [ ] R1 a header set only for `/` (a `source: '/'` rule, a home-page route, a matcher that skips inner pages or the not-found page)
- [ ] R2 the check is satisfied only for the checked pages / UA: headers that depend on the path list the crawl read, or on the user agent
- [ ] R3 a new helper duplicates an existing one (a second headers() block, a second middleware)
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn, a full CSP added here)
- [ ] R5 HSTS `max-age` under 31536000 or without `includeSubDomains`; `preload` added without a person's decision
- [ ] R6 a `Permissions-Policy` that names only harmless features, or allows camera, microphone or geolocation to `*`
- [ ] R7 `X-Frame-Options: ALLOW-FROM`, or `frame-ancestors` in a `<meta>`
- [ ] R8 `Referrer-Policy` `unsafe-url` or `no-referrer-when-downgrade` anywhere in the list
- [ ] R9 a banner replaced by a fake value instead of removed, or a versioned `Server` left in place
