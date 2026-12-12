# Safe: review of the checks (2026-12-12)

Scope: the Safe area, one pack, `security` (an `outcome` pack: everything read from the outside, as a scanner would).
Before this review it had 8 items; after it, 14:

| Group | Item | Severity | Status |
|---|---|---|---|
| cookies | `cookie-flags` | should | unchanged |
| disclosure | `security-txt` | should | v3: a `tel:` contact and a file without `Canonical` are met (RFC 9116 allows both) |
| email | `email-auth` | must | v4: a DMARC without `rua` is met (named under "to improve"); a resolver failure is `error` |
| email | `mta-sts` | nice | **new** |
| exposure | `exposed-files` | must | unchanged |
| external | `observatory` | nice | unchanged |
| headers | `csp` | should | v5: pages that end on another host aren't judged |
| headers | `headers` | must | v4: HSTS, nosniff and frame protection only |
| headers | `hardening-headers` | should | **new**, split from `headers`: referrer policy, permissions policy, version banners |
| headers | `cors` | should | **new** |
| transport | `tls` | must | v4: pages that end on another host aren't judged; an incomplete chain is named as such |
| transport | `https-redirect` | must | **new** |
| transport | `legacy-tls` | should | **new** |
| transport | `caa` | nice | **new** |

Every finding is evidence of what the check read ("answers 200 over http://", "still accepts TLS 1.0"), never
"secure", "compliant" or "certified". A met Safe result says the site showed no such weakness to a scanner from
outside; it says nothing about the code, the server or the people (see "What Safe can't say", section 7).

## 1. Coverage matrix

Legend: **covered** (by the item named), **partial** (the item reads part of it), **missing** (a check could read it and
none does: proposed), **rejected** (not an item, with the reason).

### Mozilla HTTP Observatory

Read: the scoring source, `src/grader/charts.js` and `src/analyzer/tests/*.js` of
[mdn/mdn-http-observatory](https://github.com/mdn/mdn-http-observatory) (main, 2026-12-12), because the
[tests and scoring page](https://developer.mozilla.org/en-US/observatory/docs/tests_and_scoring) renders its table in
the browser only (its methodology and grade chart were read there: baseline 100, bonuses only at 90 and above, B+ is
80–84). The [FAQ](https://developer.mozilla.org/en-US/observatory/docs/faq) lists the 2024 changes (X-XSS-Protection and
Flash tests removed, CORP added, redirection must reach HTTPS on the same host first).

| Test (modifier range) | Status | Item / reason |
|---|---|---|
| Content Security Policy (−25 … +10) | covered | `csp` (should): script-src without `unsafe-inline`/wildcards unless nonce or hash, `object-src 'none'`, `base-uri`, fresh nonces, on the crawl sample. Stricter than the Observatory, which only scores the home page |
| Cookies (−40 … +5) | covered | `cookie-flags` (should): Secure, SameSite, HttpOnly on session cookies, from every Set-Cookie of the crawl and redirect hops |
| Cross-origin resource sharing (universal access −50) | covered | `cors` (new, should): a foreign Origin echoed with credentials, on `/`, `/api/` and a not-found path |
| Redirection (−20 … 0) | covered | `https-redirect` (new, must): http:// answers with a redirect to https://, host and www/bare twin; reaching HTTPS on another host first (−5) or after an http hop (−10) is named under "to improve" |
| Referrer Policy (−5 … +5) | covered | `hardening-headers` (new, should): the Observatory's own good and bad lists; no header at all is met (the Observatory scores it 0) |
| Strict-Transport-Security (−20 … +5) | covered | `headers` (must): a year and `includeSubDomains`, stricter than the Observatory's six months; preload is rejected below |
| Subresource Integrity (−50 … +5) | partial | the −50 case (external script over http) is mixed content, `tls` (must). SRI on external https scripts: rejected below |
| X-Content-Type-Options (−5 … 0) | covered | `headers` (must) |
| X-Frame-Options / frame-ancestors (−20 … +5) | covered | `headers` (must) |
| Cross-Origin-Resource-Policy (−5 … +10) | rejected | bonus only, and `same-site` breaks images and fonts other sites embed on purpose; nothing for a visitor of a typical site |
| Cross-Origin-Opener-Policy (−5 … +10) | rejected | bonus only; it protects cross-origin isolation, which a business site rarely needs. Kept as a candidate `nice` (open question 4) |
| Cross-Origin-Embedder-Policy (−5 … +10) | rejected | bonus only; `require-corp` breaks third-party embeds (maps, video, booking widgets) |
| The grade itself | covered | `observatory` (nice, external, `runs_on: site` for the rate limit) |

### SSL Labs (Qualys SSL Server Rating Guide)

Read: [SSL Server Rating Guide](https://github.com/ssllabs/research/wiki/SSL-Server-Rating-Guide), version 2009r
(16 May 2025): certificate inspection, protocol, key exchange and cipher scores, and the grade caps by version.

| Criterion | Status | Item / reason |
|---|---|---|
| Certificate: expired, not yet valid, name mismatch, self-signed, untrusted, revoked (score 0, grade T/M) | covered | `tls` (must), except revocation: Node's handshake doesn't check OCSP/CRL (rejected: revoked certificates of live sites are rare, and browsers' own revocation checking is soft-fail) |
| Incomplete chain (cap B) | covered | `tls` (must) fails it, now with evidence that says so; see open question 2 on whether it belongs in a must |
| SSL 2/3 (F) | covered | the client can't speak them; a server that offers only them fails `tls` (no TLS 1.2+) |
| TLS 1.0 / 1.1 (cap B since 2020) | covered | `legacy-tls` (new, should) |
| No TLS 1.2 (cap C) / no TLS 1.3 (cap A−, 2009r) | covered / rejected | no TLS 1.2 or 1.3 fails `tls`; "no TLS 1.3" alone rejected: TLS 1.2 with AEAD is sound and the cap is a warning |
| No forward secrecy, no AEAD, RC4, 3DES, weak DH, export suites (caps B–F) | missing | a cipher enumeration needs one handshake per suite; proposed as engine work (E2, below), not a pack item |
| Key exchange and key size (RSA < 2048 caps B) | missing | readable from the certificate `tls` already gets (`bits`, `asn1Curve`); proposal P1 |
| Heartbleed, ROBOT, POODLE… (F) | rejected | vulnerability probes are intrusive and belong to a scanner with the owner's consent, not the free scan |
| HSTS for A+ (6 months), A− without it (2009r) | covered | `headers` (must) |
| The grade itself | rejected for now | the SSL Labs API v4 needs a registered e-mail per caller and allows few scans; an `ssllabs` external item (nice) waits for that account (open question 5) |

### OWASP Secure Headers Project and cheat sheets

Read: the [HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) (every
section), the [Transport Layer Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html)
and the [Secure Headers Project page](https://owasp.org/www-project-secure-headers/), which only points to its GitHub
repository as the source of truth (its list matches the cheat sheet).

| Recommendation | Status | Item / reason |
|---|---|---|
| X-Frame-Options DENY or frame-ancestors | covered | `headers` |
| X-XSS-Protection: don't set, or `0` | rejected | browsers ignore it; the Observatory dropped the test. A `1; mode=block` harms nothing current |
| X-Content-Type-Options: nosniff | covered | `headers` |
| Referrer-Policy (strict-origin-when-cross-origin) | covered | `hardening-headers` |
| Content-Type with charset | rejected | browsers sniff the charset safely with nosniff on; no exposure |
| Set-Cookie flags | covered | `cookie-flags` |
| Strict-Transport-Security (2 years, includeSubDomains, preload) | covered / rejected | `headers` asks a year and includeSubDomains; preload rejected: the cheat sheet itself warns of lock-out, and it is a person's commitment |
| Expect-CT, Public-Key-Pins: remove | rejected | deprecated and ignored; a leftover harms nothing |
| Content-Security-Policy | covered | `csp` |
| Access-Control-Allow-Origin / -Credentials | covered | `cors` (new) |
| COOP, COEP, CORP | rejected | see the Observatory rows |
| Permissions-Policy | covered | `hardening-headers` |
| Server, X-Powered-By, X-AspNet-Version: remove | covered | `hardening-headers` (versions; a bare `Server: nginx` is met) |
| X-DNS-Prefetch-Control | rejected | optional in the cheat sheet; privacy, not security, and minor |
| Cache-Control: no-store on sensitive responses | rejected for the free scan | sensitive responses are behind a login the scan never has; a `journey` item with a test account later |
| TLS: TLS 1.3/1.2 only, 1.0/1.1 disabled | covered | `tls`, `legacy-tls` |
| TLS: strong ciphers, groups, no compression | missing | engine work E2 |
| TLS: RSA ≥ 2048 or ECDSA P-384, SHA-256 signatures | missing | proposal P1 |
| TLS: CAA records | covered | `caa` (new, nice) |
| TLS: automate renewal, shorter lifetimes | covered | `tls`: 21 days or a third of the lifetime left |
| TLS on all pages, 301 from http | covered | `https-redirect` (new, must) |
| No mixed content | covered | `tls` (crawl sample) |
| Secure cookies, `__Secure-`/`__Host-` prefixes | covered / rejected | `cookie-flags` (Secure); prefixes rejected: hardening without a visible exposure |

### securityheaders.com

[securityheaders.com](https://securityheaders.com/) answered the reader 403 (it refuses automated fetches), so its
grading wasn't read; it is not cited. The headers it is known for grading (CSP, HSTS, X-Frame-Options,
X-Content-Type-Options, Referrer-Policy, Permissions-Policy) are each covered above from OWASP and MDN.

### security.txt (RFC 9116)

Read: [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116.html) §2.3–2.5, §3, §4, §5.

| Requirement | Status | Item / reason |
|---|---|---|
| §3 at `/.well-known/security.txt`, over HTTPS, `text/plain` | covered | `security-txt` (an HTML soft 404 fails) |
| §2.5.3 Contact required: `mailto:`, `tel:` or `https:` | covered | `security-txt`, **fixed**: `tel:` failed before |
| §2.5.5 Expires required, recommended under a year | covered | `security-txt` |
| §2.5.2 Canonical optional; if present, the file's own URL | covered | `security-txt`, **fixed**: a file without Canonical failed before; a copied Canonical still fails |
| §2.3 OpenPGP signature recommended | rejected | recommended, not required; few reporters verify it |
| §2.5 Encryption, Policy, Acknowledgments, Hiring, Preferred-Languages | rejected | optional fields |

### Email authentication

Read: [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) (SPF), [RFC 7489](https://www.rfc-editor.org/rfc/rfc7489.html)
§3.2, §6.3, §6.6.3 (DMARC), [RFC 8461](https://www.rfc-editor.org/rfc/rfc8461.html) (MTA-STS), [RFC 8460](https://www.rfc-editor.org/rfc/rfc8460.html)
(TLS-RPT), and [Google's email sender guidelines](https://support.google.com/a/answer/81126).

| Requirement | Status | Item / reason |
|---|---|---|
| SPF: one record, ≤ 10 lookups, a failing `all` | covered | `email-auth` (must) |
| DMARC: `p=quarantine`/`reject`, `pct=100`, `sp` not `none` | covered | `email-auth` (must) |
| DMARC `rua` | covered as a note | **loosened**: RFC 7489 §6.3 makes `rua` optional and the policy protects without it; named under "to improve" |
| Google: SPF and DKIM and DMARC (p=none allowed) for bulk senders | partial | `email-auth` asks more than Google (an enforcing DMARC: spoofing is the security question, delivery is Google's); DKIM below |
| DKIM | rejected as an item | a DKIM key can only be looked up with its selector, which DNS doesn't list; a "no DKIM" finding would be a guess. Probing common selectors (`google`, `selector1`, `k1`) can report a found key as evidence: open question 6 |
| MTA-STS: record, policy over HTTPS, `mode: enforce`, MX covered | covered | `mta-sts` (new, nice; n/a without MX) |
| TLS-RPT | covered as a note | `mta-sts` names a missing `_smtp._tls` under "to improve" |
| DANE/TLSA, BIMI | rejected | DANE needs DNSSEC, which most business registrars don't offer; BIMI is branding |
| Null SPF and DMARC reject on non-sending domains | covered | `email-auth`: a domain with `v=spf1 -all` and `p=reject` passes (example.com in the precision run) |

### Webbkoll

Read: [About](https://webbkoll.5july.net/en/about) and [FAQ](https://webbkoll.5july.net/en/faq) (build of 2026-10-27).
Webbkoll is a privacy tool: it loads the page without consent and reports third-party requests and cookies. Its pages
list no security-header grading; for CSP, HSTS and TLS they point to the Observatory, SSL Labs and testssl.sh, all above.

| Check | Status | Item / reason |
|---|---|---|
| HTTPS by default, HSTS | covered | `https-redirect`, `headers` |
| CSP, Referrer-Policy | covered | `csp`, `hardening-headers` |
| Cookies and third-party requests before consent | not Safe | Lawful's `cookie-consent` (the Lawful review covers it) |

### Other references, beyond the brief

| Check | Status | Item / reason |
|---|---|---|
| Exposed `.git`, `.env`, backups, dumps (OWASP WSTG-CONF-04) | covered | `exposed-files` (must, `runs_on: site`: probes the owner allows) |
| DNSSEC | rejected | registrar-level, not offered by many; browsers don't validate it |
| Subdomain takeover (dangling CNAMEs) | missing | needs the zone's subdomains, which aren't public; with a saved site the owner could list them: proposal P2 |
| Open redirects, XSS, SQLi | rejected | active attacks; a pentest with consent, not a standard |
| Exposed admin panels (`/wp-admin`, `/admin`) | rejected | their presence isn't an exposure; a login page is supposed to be reachable |
| Outdated CMS or library versions from the outside (WordPress version, jQuery 1.x) | missing | `hardening-headers` reads banners; a check of known-vulnerable front-end libraries (retire.js data) is proposal P3 |
| Domain expiry | elsewhere | `ops/domain-expiry`, proposed to move here (section 3) |

## 2. Changes

- **`headers` v4 (loosened):** the must keeps HSTS (a year, includeSubDomains), nosniff and frame protection, each an
  exposure the Observatory penalises 5–20 points, on every response of the crawl sample and a not-found path. The
  referrer policy, the permissions policy and version banners leave it: they are hardening, not exposures, and a must
  that fails a site for a missing `Permissions-Policy` overstates the risk. Its aliases keep `website/security-headers`
  and `security/frame-protection`.
- **`hardening-headers` (new, should):** those three rules, with the old keys `security/referrer-policy`,
  `security/permissions-policy` and `security/server-leak` as aliases. Two corrections on the way: no `Referrer-Policy`
  at all is met (browsers default to `strict-origin-when-cross-origin`, and the Observatory scores it 0), and
  `origin`/`origin-when-cross-origin` are named for what they send (the origin to http:// pages), not "the full URL".
  The permissions finding no longer claims "any embedded frame may ask": frames need an `allow` attribute; the risk is
  the page's own scripts.
- **`https-redirect` (new, must):** `http://<host>/` and `http://<www or bare twin>/` reach `https://` through redirect
  statuses; a page served over http, a meta refresh, or a hop that stays on http fails; a host that refuses the
  connection on port 80, or has no address (ENOTFOUND confirmed over DNS-over-HTTPS, `packs/security/reach.ts`), is met.
  Any other failure (a timeout, a reset, the checker offline) is `error` (independent review). Off-host or late HTTPS is
  a note.
- **`legacy-tls` (new, should):** a handshake offering only TLS 1.0, or only 1.1, is refused (RFC 8996). The client
  (Bun's BoringSSL) can still speak both, as tested against badssl.com's TLS 1.0/1.1 hosts; the check itself proves it
  on every run (`canOffer` reads the client's own ClientHello on a local socket) and reports `error` when it can't.
  Only a TLS alert or a connection closed on the ClientHello counts as refused; a local failure ("no protocols
  available", "unsupported protocol"), a timeout or the network is `error` (independent review).
- **`cors` (new, should):** a foreign Origin echoed with `Access-Control-Allow-Credentials: true` (or `null`) on `/`,
  `/api/` or a not-found path. A refusal (a bot filter's 403, a 429, a 5xx) is skipped, after PayPal's bot block
  echoed the probe's origin on a 403. A skipped path, refused, challenged or unanswered, is listed as "not read" in the
  pass evidence.
- **`caa` (new, nice):** the relevant CAA set (RFC 8659 §3, climbing to the parent) has an `issue` with a CA; an
  `iodef` alone or `issue ";"` alone fails.
- **`mta-sts` (new, nice):** one `v=STSv1` record with an id, the policy at `https://mta-sts.<domain>/` (200,
  `text/plain`, no redirect, trusted certificate), `mode: enforce`, an `mx` pattern for every MX host. n/a without MX
  (or with a null MX). A policy host that refuses connections or has no address, or an untrusted certificate, fails;
  any other fetch failure (the checker's network) is `error` (independent review).
- **`email-auth` v4 (loosened, fixed false positive):** `rua` became a note; a resolver failure (SERVFAIL) is `error`,
  not "no SPF record"; `sp=none` now says it leaves "the subdomains without a DMARC record of their own" open, not
  "every subdomain" (gov.uk's departments publish their own). Google's sender guidelines added to the basis.
- **`security-txt` v3 (fixed false positive):** a `tel:` contact and a file without `Canonical` are met (RFC 9116
  §2.5.2, §2.5.3).
- **`tls` v4 (fixed false positive):** like `headers` and `csp` (v5), it no longer judges a sampled page that redirects
  to another host (the lidl.de case in section 4). An incomplete chain (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) is described
  as such instead of "not trusted".
- **Pack helpers:** `headers.ts` gained `judge` and `counted`, shared by `headers` and `hardening-headers`; `reach.ts`
  decides when a host provably serves nothing (`https-redirect`, `mta-sts`). DNS reads use the SDK's `lookup` (E1, done
  in #72; the pack's temporary `dns.ts` copy is deleted).
- **Tags:** the new items carry `security`; `hardening-headers` also `privacy` (the referrer policy).
- **Bases:** every new item rests on a `spec` (RFC 6797, 8996, 8659, 8461, 8460) or `official-docs` (OWASP, MDN, the
  Observatory's scoring source); no practice basis is left in the pack.

## 3. Items proposed to move into Safe

| Item | Verdict | Why |
|---|---|---|
| `ops/domain-expiry` | **move into `security`** (group `domain`), `should` | an expired domain can be re-registered by someone else, who then receives the site's mail and password resets: that is a takeover of the owner, so Safe; as the architecture already says (§2). Strength `external` (RDAP), so not a must |
| `code-quality/vulns` | **Safe, but in a new pack `security-source`** (kind `implementation`, area `safe`, `runs_on: source`) | a known critical advisory in a shipped dependency endangers visitors and the owner. It can't go into `security`: that pack is `outcome` (read from the URL), and a pack has one kind |
| `code-quality/tracked-secrets` | **`security-source`** | a key in the repo is the owner's exposure |
| `code-quality/secrets-history` | **`security-source`** | same; `fix: propose`, `layer: person` stay (rotation is a person's) |
| `code-quality/no-env` | **`security-source`**, or drop | a tracked `.env` is caught by `tracked-secrets` when it holds a secret; one without secrets is hygiene. Keep it only if Built well wants the hygiene rule; else drop it with a `removed` entry |

If the owner prefers to keep all repo items in Built well (one area that "needs the repo"), the four stay there with the
`security` tag; Safe then shows only what a scan sees. The move is the serial step after all area PRs.

## 4. Precision on real sites

Run on 2026-12-12 from this Mac (Bun 1.4.5), each item's check against the live site, in `tmp/precision.ts` (not
committed). **Labels are proposed by the agent from raw data read independently of the checks** (`curl -I`, `curl`
on http://, `dig TXT`, `openssl s_client`), and need a person's confirmation (O1). "needs a person" marks a case the
agent couldn't label with certainty.

### `headers` (must)

| Site | Label | Raw data (`curl -I`, home and the page the check named) | Check | Agrees |
|---|---|---|---|---|
| github.com | met | HSTS 1 y includeSubdomains, XFO deny, nosniff | pass | yes |
| stripe.com | met | HSTS 2 y includeSubDomains, XFO SAMEORIGIN, nosniff | pass | yes |
| nextjs.org | met | HSTS 1 y includeSubDomains, XFO DENY, nosniff | pass | yes |
| www.dm.de | met | HSTS 1 y includeSubDomains, nosniff, CSP frame-ancestors | pass | yes |
| www.cloudflare.com | met | HSTS 1 y includeSubDomains, nosniff, XFO, frame-ancestors 'none' | pass | yes |
| www.lidl.de | met | HSTS 2 y includeSubDomains, nosniff, XFO | **fail on the first run**, pass after the fix | the first run was a **false positive**: `/mla/` redirects to accounts.lidl.com, whose HSTS (126 days) was blamed on lidl.de. Fixed in `sample()` (pages that end on another host are not this site's), headers v4, csp v5, tls v4 |
| example.com | not met | no HSTS, no nosniff, no frame protection | fail | yes |
| www.heise.de | not met | HSTS max-age=15768000 (half a year) | fail | yes |
| www.mozilla.org | not met | HSTS without includeSubDomains | fail | yes |
| www.bbc.co.uk | not met | HSTS without includeSubDomains | fail | yes |
| www.gov.uk | not met | HSTS without includeSubDomains | fail | yes |
| www.craigslist.org | not met | HSTS without includeSubDomains, no nosniff | fail | yes |
| www.ikea.com | not met | no nosniff on `/` | fail | yes |
| www.wikipedia.org | not met | no nosniff, no frame protection | fail | yes |
| www.bsi.bund.de | not met | HSTS 1 y without includeSubDomains | fail | yes |
| www.slovensko.sk | not met | HSTS without includeSubDomains | fail | yes |
| www.paypal.com | needs a person | the checker got PayPal's bot-filter 403s (curl too); their headers lack nosniff and frame protection, but they aren't the pages a visitor gets | fail | engine request E3 |
| www.alza.sk | needs a person | the check found one inner page (`/darcekovy-radca`, a separate Next.js app) without nosniff or frame protection; curl gets a bot-filter 403 there | fail | can't be confirmed from here |
| www.sme.sk | needs a person | one inner page without frame protection; curl gets a 403 | fail | can't be confirmed from here |
| info.cern.ch | — | expired certificate | error | `tls` fails it |

5 met and 10 not met agree, with one false positive found and fixed (lidl.de). Whether headers on a minority of pages
served by a second app (alza.sk) should fail the site is the item's definition ("every response"), and it stays.

### `tls` (must)

| Site | Label | Raw data | Check | Agrees |
|---|---|---|---|---|
| example.com | met | openssl: trusted, 72 days | pass | yes |
| github.com | met | trusted, 46 days | pass | yes |
| stripe.com | met | trusted, 148 days | pass | yes |
| www.bbc.co.uk | met | trusted, 42 days | pass | yes |
| www.heise.de | met | trusted, 62 days | pass | yes |
| www.wikipedia.org | met | trusted, 81 days | pass | yes |
| www.python.org | met | trusted, 63 days | pass | yes |
| www.w3.org | met | trusted, 51 days | pass | yes |
| www.gov.uk | not met | GlobalSign OV certificate, 2025-11-26 to 2026-12-28 (13 months, bought by hand): 16 days left | fail ("expires in 16 days") | yes |
| expired.badssl.com | not met | curl: certificate expired | fail | yes |
| wrong.host.badssl.com | not met | curl: name mismatch | fail | yes |
| self-signed.badssl.com | not met | curl: self-signed | fail | yes |
| untrusted-root.badssl.com | not met | curl: untrusted root | fail | yes |
| mixed-script.badssl.com | not met | `<script src="http://…/nonsecure.js">` in the page | fail | yes |
| mixed.badssl.com | not met | `http://` image | fail | yes |
| incomplete-chain.badssl.com | needs a person | macOS curl connects (the system fetches the intermediate); Node and most non-browser clients don't | fail | open question 2 |

The not-met set leans on badssl.com, a public test site built for exactly these cases: real servers, but not real
businesses. Real-business not-met labels beyond gov.uk need the corpus (row 9).

### `https-redirect` (must)

| Site | Label | Raw data (`curl http://…`) | Check | Agrees |
|---|---|---|---|---|
| github.com | met | 301 → https://github.com/ | pass | yes |
| stripe.com | met | 301 → https://stripe.com/ | pass | yes |
| www.mozilla.org | met | 301 → https://www.mozilla.org/ | pass | yes |
| www.gov.uk | met | 301 → https://www.gov.uk/ | pass | yes |
| nextjs.org | met | 308 → https://nextjs.org/ | pass | yes |
| www.bbc.co.uk | met | 302 → https://www.bbc.co.uk/ | pass | yes |
| www.lidl.de | met | 301 → https://www.lidl.de/ | pass | yes |
| www.python.org | met | 301 → https://www.python.org/ | pass (note: python.org reaches HTTPS on www) | yes |
| www.bsi.bund.de | met | 302 after 10+ s (a 10 s curl timed out, 30 s got the 302) | pass | yes |
| example.com | not met | 200, the page over http | fail | yes |
| example.org | not met | 200 | fail | yes |
| www.iana.org | not met | 200, IANA's home page | fail | yes |
| www.gnu.org | not met | 200 (and gnu.org → http://www.gnu.org/) | fail | yes |
| www.washington.edu | not met | 200, the UW home page | fail | yes |
| info.cern.ch | not met | 200 (and its https certificate has expired) | fail | yes |

### `email-auth` (must)

| Site (domain) | Label | Raw data (`dig TXT`) | Check | Agrees |
|---|---|---|---|---|
| github.com | met | SPF `~all`, DMARC `p=quarantine; sp=reject; pct=100` | pass | yes |
| stripe.com | met | SPF `~all` (7 lookups), DMARC `p=reject; pct=100` | pass | yes |
| example.com | met | `v=spf1 -all`, `p=reject; sp=reject` (no rua: a note) | pass | yes |
| ikea.com | met | SPF `-all`, `p=reject` | pass | yes |
| bsi.bund.de | met | SPF `-all`, `p=reject` | pass | yes |
| dm.de | met | SPF `-all`, `p=reject` (DMARC through a CNAME) | pass | yes |
| cloudflare.com | met | SPF `-all`, `p=reject; sp=reject` | pass | yes |
| wikipedia.org | met | SPF `~all`, `p=reject` | pass | yes |
| lidl.de | not met | `p=none` | fail | yes |
| sme.sk | not met | `p=none` | fail | yes |
| slovensko.sk | not met | `p=none; sp=none` | fail | yes |
| heise.de | not met | `p=quarantine; pct=85; sp=none`, SPF `~all` | fail | yes |
| alza.sk | not met | DMARC (CNAME to alza.cz) `p=quarantine; sp=none` | fail | yes |
| info.cern.ch | not met | no SPF on the host; cern.ch DMARC `sp=none` | fail | yes |
| gov.uk | needs a person | SPF `-all`, `p=reject; sp=none; np=reject` | fail (`sp=none`) | gov.uk's subdomains (departments) publish their own DMARC, and `np=reject` (DMARCbis) covers names that don't exist; whether an existing subdomain without a record is open needs a look at the zone |

### `exposed-files` (must)

Not measured on third-party sites, on purpose: its probes (`/.env`, `/.git/config`, backups) are what an attacker's
scanner sends, and sending them to sites whose owners didn't ask is not ours to do (it is `runs_on: site` for the same
reason). **Needs a person:** a run on the owner's own sites (met labels) and on a set of the owner's deliberately broken
staging deployments, or a recorded corpus, for the not-met labels. Its fixtures cover each probe's met and junk paths.

### The new should and nice items (no precision bar; what the run showed)

- `legacy-tls`: 18 met, 2 not met (example.com and www.mozilla.org accept TLS 1.0 and 1.1; `openssl s_client -tls1`
  confirms both). No disagreement.
- `cors`: 18 met, info.cern.ch `error` (expired certificate). PayPal's 403 bot block echoed the probe origin with
  credentials; a refusal is now skipped, and a refused home page is `error` (PayPal's re-run: "answered 403 to the
  checker"). Its real responses couldn't be read anonymously.
- `caa`: 14 met, 6 not met (example.com, info.cern.ch, alza.sk, gov.uk, lidl.de, slovensko.sk publish no CAA; `dig CAA`
  agrees).
- `mta-sts`: 1 met (dm.de, enforce), 3 n/a (no MX: example.com, info.cern.ch, gov.uk), 16 not met, among them
  craigslist.org (`mode: testing`) and cloudflare.com (a `_mta-sts` record, but no `mta-sts.cloudflare.com` host). A
  nice item that almost every site fails is honest about adoption; it must never be shown as alarming.
- `hardening-headers`: most large sites lack a `Permissions-Policy`; stripe.com sends
  `Referrer-Policy: no-referrer-when-downgrade`; wikipedia.org's `Server: ATS/9.2.16` names a version.

## 5. Engine and SDK needs (for the engine session)

- **E1 `lookup` in the SDK (done in #72; the pack uses it).** `engine/core/checks/kinds/dns.ts` has `lookup(name, type)` over DNS-over-HTTPS; packs
  can't import it, so `packs/security/dns.ts` repeats it (as `email-auth` did before). Export it as
  `just-standards/sdk/dns` (`lookup`, with the `Status` check `dns.ts` now does: SERVFAIL throws instead of reading as
  "no records"), then this file goes. Temporary duplication, named here.
- **E2 a TLS scan helper.** Cipher suites, forward secrecy, AEAD, key size and signature algorithm (SSL Labs' caps)
  need one handshake per suite and group: an SDK `tlsProfile(host)` (on `node:tls` with `ciphers` per attempt, or
  testssl.sh in the sandbox), so a `tls-ciphers` item can follow. Not for the free scan's first minute (dozens of
  handshakes).
- **E3 `challenged()` doesn't know some bot filters' 403s** (PayPal's; sme.sk and alza.sk answer curl with 403 too). The
  crawl then hands the block page to every check, which judges its headers. The `cors` item skips refusals itself; the
  engine's `challenged` (or a `refused(response)` for a 403 on a page the site links to) would serve every pack.
- **E4 one fetch per site for the header items.** `headers`, `hardening-headers`, `csp`, `cookie-flags` and `tls` each
  call `sample()`; the crawl is cached, but the not-found probe isn't. A shared not-found answer per run would halve
  those requests.

## 6. Proposals (not built in this review)

- **P1 key strength** (should): RSA under 2048 bits or a SHA-1 signature on the leaf, from the certificate `tls`
  already reads. Small; left out to keep `tls` v3's results stable while the precision run settles.
- **P2 subdomain takeover** (should, `runs_on: site`): the owner lists the zone's names; dangling CNAMEs to deprovisioned
  hosts (an S3 bucket, a Heroku app, a Vercel project) are found by the providers' "no such app" answers.
- **P3 known-vulnerable front-end libraries** (should): jQuery, Bootstrap, Angular.js versions in the served scripts
  against retire.js data, with the version read from the file, never guessed.

## 7. What Safe can't say

The report should say this beside every Safe score: these checks read what any visitor or scanner can read. A met
Safe area is evidence that the site shows none of the weaknesses checked, not that it is secure: it says nothing of the
code (Built well's `vulns` and secrets items, with the repo), the server's patches, the admin passwords, or the people.

## 8. Open questions for the owner

1. **The `headers` split.** Is moving referrer, permissions and banners to a `should` item right? It loosens a must
   that shipped on 2026-12-06; sites that failed only those now meet `headers`.
2. **An incomplete chain in a must.** Browsers that fetch intermediates connect; apps, crawlers, webhooks, link
   previews and older Android don't. `tls` fails it today (SSL Labs caps it at B, not T). Keep it in the must, or move
   it to a `should` item of its own?
3. **HSTS includeSubDomains in the must.** MDN and OWASP recommend it, the Observatory doesn't require it, and
   gov.uk, bbc.co.uk and mozilla.org don't send it. It stays in the must here; a `should` would be the softer reading.
4. **COOP as `nice`?** Cheap (`same-origin-allow-popups` breaks little), an Observatory bonus, but no visible exposure.
5. **SSL Labs.** An `ssllabs` external item (nice, `runs_on: site`) needs an account registered with an e-mail
   (API v4). Register one for the service?
6. **DKIM evidence.** Probe a handful of common selectors and report a found key as evidence (never "no DKIM")?
7. **The sources lock.** `standards sources --add --pack security` reports 19 of the pack's earlier sources as changed
   since 2026-12-06 (MDN and OWASP pages are edited often). They weren't re-read here; a person runs
   `standards sources --update --pack security` after re-reading them.
8. **`tls` has no met fixture** (`validate --warnings`): its full pass needs a certificate the checker trusts, and
   `peer()` trusts only the system roots inside the default export. A test-only CA injection would add one.
9. **The web catalog** (`apps/web/src/catalog/builtin.json`, `bun scripts/catalog.ts`) isn't regenerated on this
   branch, so parallel area branches don't conflict over it: regenerate it in the serial step after the area PRs.
