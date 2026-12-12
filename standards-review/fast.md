# Fast: the area review (Stage 2)

Pack: `performance` (area `fast`), version 8 → 9. Branch `claude/review-fast-51267e`. Reviewed 2026-12-12.

**The question the area answers:** does the site load and respond fast for real visitors?

**Two kinds of evidence:**
- **Field data** (what real Chrome users got, CrUX through PageSpeed Insights) is the verdict. Only `cwv` reads it, on saved sites (`runs_on: site`).
- **Anonymous items** read the page itself and run on the free scan: they explain *why* a page is slow, each on one cause a person can fix.

## 1. What was read

Every reference below was read live on 2026-12-12. Sections are the page's own headings.

| Reference | URL | What it gave |
|---|---|---|
| web.dev, Web Vitals | https://web.dev/articles/vitals | "Core Web Vitals": LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 at p75, by device. "Lab tools": Lighthouse can't measure INP; TBT is a proxy, not a substitute. TTFB, FCP and TBT are supporting metrics |
| web.dev, LCP / INP / CLS | https://web.dev/articles/lcp, https://web.dev/articles/inp, https://web.dev/articles/cls | Poor above 4 s / 500 ms / 0.25. "What if no INP value is reported?": no input, no INP. CLS in the lab sees load-time shifts only |
| web.dev, Defining the thresholds | https://web.dev/articles/defining-core-web-vitals-thresholds | "Choice of percentile": p75; one threshold for mobile and desktop |
| web.dev, TTFB | https://web.dev/articles/ttfb | "What is a good TTFB score?": ≤ 0.8 s good, > 1.8 s poor, a rough guide; includes redirects, DNS, TLS; 103 Early Hints |
| web.dev, Optimize TTFB | https://web.dev/articles/optimize-ttfb | "Avoid multiple page redirects"; HSTS skips the HTTP hop; Early Hints can mask TTFB |
| PSI, About | https://developers.google.com/speed/docs/insights/v5/about | "Real-user experience data": CrUX, 28 days; page data, else origin, else none. "Core Web Vitals": all three good at p75; INP without data → judged on LCP and CLS; LCP or CLS without data → **not assessable**. Lab: simulated Moto G4 |
| PSI API reference | https://developers.google.com/speed/docs/insights/v5/reference/pagespeedapi/runpagespeed | `loadingExperience` / `originLoadingExperience` with `metrics`, `overall_category` (FAST, AVERAGE, SLOW, NONE) |
| CrUX methodology | https://developer.chrome.com/docs/crux/methodology | "Eligibility": publicly discoverable (200, not noindex) and "sufficiently popular" (threshold not disclosed); query strings stripped |
| Lighthouse scoring | https://developer.chrome.com/docs/lighthouse/performance/performance-scoring | Weights FCP 10, SI 10, LCP 25, TBT 30, CLS 25 (Lighthouse 10; unchanged in 13); 90–100 good |
| Lighthouse 13 release | https://developer.chrome.com/blog/lighthouse-13-0 | Most audits replaced by insights; removed without replacement: offscreen-images, preload-fonts, uses-rel-preload, third-party-facades, no-document-write, uses-passive-event-listeners |
| Performance insights | https://developer.chrome.com/docs/performance/insights | The 19 insights (matrix below) |
| Lighthouse audit pages | developer.chrome.com/docs/lighthouse/performance/{uses-long-cache-ttl, uses-text-compression, total-byte-weight, render-blocking-resources, redirects, font-display, dom-size, server-response-time, uses-rel-preconnect, efficient-animated-content} | Text compression skips files under 1.4 KiB; total weight: aim below 1,600 KiB, flagged over 5,000 KiB; redirects fail at 2+; server response fails over 600 ms (stricter than the 800 ms TTFB guide); DOM size warns at about 800 nodes, errors at about 1,400 |
| web.dev, Performance budgets 101 | https://web.dev/articles/performance-budgets-101 | "Examples of budgets": 170 KB of JavaScript on mobile (an example, not a rule) |
| MDN, HTTP caching | https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching | Versioned URLs `max-age=31536000, immutable`; HTML `no-cache` with validators; heuristic caching when no `Cache-Control` |
| MDN, Cache-Control | https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control | `immutable`, `no-cache` (store, revalidate) vs `no-store` |
| RFC 9111 / RFC 8246 | https://www.rfc-editor.org/rfc/rfc9111.html, https://www.rfc-editor.org/rfc/rfc8246.html | 4.2 Freshness, 4.2.2 heuristic freshness, 4.3 Validation, 5.2.2.x directives; RFC 8246 §2: `immutable` applies **only while the response is fresh** |
| MDN, Compression | https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Compression | "End-to-end compression": compress all text, not images, audio or video |
| web.dev, HTTP cache | https://web.dev/articles/http-cache | "Long-lived caching for versioned URLs"; "Server revalidation for unversioned URLs" |
| web.dev, Optimize LCP | https://web.dev/articles/optimize-lcp | "1. Eliminate resource load delay": the LCP image discoverable in the HTML; never lazy-load it; `fetchpriority="high"` on one or two images |
| web.dev, Lazy loading | https://web.dev/articles/browser-level-image-lazy-loading | "Always eager-load images visible in the first viewport"; width and height on every image |
| web.dev, Fetch priority | https://web.dev/articles/fetch-priority | `fetchpriority="high"` on the LCP image; preload for CSS backgrounds |
| web.dev, Optimize CLS | https://web.dev/articles/optimize-cls | "Images without dimensions": always width and height (or `aspect-ratio`); fonts; late content |
| web.dev, Image performance | https://web.dev/learn/performance/image-performance | `srcset` and `sizes`; AVIF and WebP |
| web.dev, Replace GIFs with video | https://web.dev/articles/replace-gifs-with-videos | 3.7 MB GIF → 551 KB MP4 |
| web.dev, Font best practices | https://web.dev/articles/font-best-practices | font-display table; WOFF2; self-hosting; subsetting |
| web.dev, Optimize web fonts | https://web.dev/learn/performance/optimize-web-fonts | "Use WOFF2—and WOFF2 only" (up to 30 % smaller than WOFF); `block` hides text up to 3 s in Chromium and Firefox |
| web.dev, bfcache | https://web.dev/articles/bfcache | `no-store` on the document has historically blocked bfcache; `unload` handlers |
| web.dev, Preconnect | https://web.dev/articles/preconnect-and-dns-prefetch | Preconnect only critical origins; unused ones close after 10 s |

Not found (404): `web.dev/articles/redirects`, `web.dev/articles/early-hints`, `developer.chrome.com/docs/lighthouse/performance/lcp-lazy-loaded` and `…/unsized-images` (the last two retired with Lighthouse 13; the insights page replaces them as a source).

## 2. Coverage matrix

Status: **covered** (by an item), **partial**, **missing** (with what would cover it), **rejected** (with the reason).

### Core Web Vitals and field data

| Reference check | Status | Item / reason |
|---|---|---|
| LCP ≤ 2.5 s at p75, field | covered | `cwv` (must, `runs_on: site`) |
| INP ≤ 200 ms at p75, field | covered | `cwv` |
| CLS ≤ 0.1 at p75, field | covered | `cwv` |
| Page data, else origin data (PSI) | covered | `cwv` (the engine's `psi` kind) |
| No field data → "can't be assessed" (PSI) | **partial: wrong** | the engine falls back to Lighthouse's lab LCP and CLS, judged against the field thresholds; see engine ask E-F1 |
| INP without data → judged on LCP and CLS (PSI) | covered | the engine skips a missing metric, but says nothing: E-F2 |
| LCP or CLS without data → not assessable | **partial: wrong** | a missing LCP or CLS is skipped and the rest can pass: E-F2 |
| Desktop segment | rejected for now | mobile is where sites fail and what Google indexes; a desktop `cwv` adds a PSI call per site. Revisit with the CrUX API (E-F3) |
| Field TTFB, FCP (supporting metrics) | rejected | not Core Web Vitals; `ttfb` covers the server side from the checker |
| Field data on the anonymous scan | missing | the CrUX API (E-F3) would make `cwv` anonymous; PSI never can be |

### Lighthouse metrics and score

| Reference check | Status | Item / reason |
|---|---|---|
| Performance score ≥ 90 | covered | `lighthouse` (nice, a diagnostic, `runs_on: site`) |
| FCP, Speed Index, TBT, lab LCP, lab CLS | partial | inside the score; individual lab metrics wait for the local lighthouse kind (row 8) and stay diagnostics, never a must (lab ≠ field) |

### Lighthouse 13 performance insights (the 19 on the insights page)

| Insight | Status | Item / reason |
|---|---|---|
| Document request latency: redirects | covered | **`redirects`** (new) |
| Document request latency: server response | covered | `ttfb` (800 ms, the web.dev guide, not Lighthouse's stricter 600 ms lab rule) |
| Document request latency: compression | covered | `static-cache` (HTML) |
| Render-blocking requests | partial | `third-party` (other hosts' blocking scripts and stylesheets, 3 pages). The site's own blocking CSS is rejected: one stylesheet in the head is normal and fast; the lighthouse kind's LCP impact is the better test |
| LCP request discovery (discoverable, not lazy, fetchpriority) | covered | **`lcp-image`** (new): discoverable and not lazy fail; `fetchpriority` is named in the evidence, not required (a hint, web.dev) |
| LCP breakdown | missing | needs a trace: lighthouse kind (row 8) |
| Layout shift culprits: unsized images | covered | **`image-dimensions`** (new) |
| Layout shift culprits: fonts, injected content | partial | `web-fonts` covers font-display; injected content needs a trace (row 8) |
| Improve image delivery: formats | covered | `modern-images` |
| Improve image delivery: sizing | covered | `modern-images` (2× in both dimensions) |
| Improve image delivery: animated GIF → video | partial | `modern-images` fails a content GIF as not AVIF/WebP; its recipe could name video. Kept |
| Font display | covered | **`web-fonts`** (new) |
| Use efficient cache lifetimes | covered | `static-cache` (hashed assets a year; unhashed revalidated) |
| Third parties (summary) | partial | `third-party` covers the blocking ones; transfer is in `page-weight`. A third-party size budget is rejected: no source gives one |
| Network dependency tree / preconnect | rejected | an opportunity without a pass line; preconnect overuse is as harmful (web.dev) |
| Modern HTTP (HTTP/2 or 3) | missing | the browser kind doesn't record the protocol: E-F5 |
| Legacy JavaScript | missing | needs the lighthouse kind's analysis (row 8) |
| Duplicated JavaScript | missing | same (row 8) |
| Optimize DOM size | rejected | a diagnostic (800 / 1,400 nodes are warnings); a big DOM matters through INP, which `cwv` measures |
| Forced reflow, CSS selector costs | rejected | trace diagnostics with no pass line; row 8 may show them as evidence |
| INP breakdown | covered in field | `cwv` (INP); the breakdown needs a trace |
| Optimize viewport for mobile | covered elsewhere | `accessibility/viewport` (width=device-width) |
| Declare a character encoding | missing, low value | a correctness check more than a speed one; proposed for Trustworthy, not added |

### Older audits not in the insights list

| Audit | Status | Item / reason |
|---|---|---|
| Avoid enormous network payloads (aim < 1,600 KiB) | covered | `page-weight` (now 1,600 KiB; was a stricter 1,500 with no source) |
| JavaScript budget | covered, our number | `page-weight` 400 KiB of script: looser than web.dev's 170 KB *example*; stays a `should` |
| Text compression of scripts and stylesheets | covered | `static-cache` v3 (was HTML only) |
| Offscreen images (removed in LH 13) | rejected | removed upstream; `page-weight` scrolls, so lazy-loading can't hide weight |
| Unsized images (kept as a diagnostic) | covered | `image-dimensions` |
| bfcache (`no-store` on the document, `unload`) | rejected for now | Chrome has been changing whether `no-store` pages can enter bfcache; the source itself says "historically". Revisit when the lighthouse kind reports bfcache failures |
| Unused JS/CSS, minify | missing | lighthouse kind (row 8) |

### HTTP caching and compression (MDN, RFC 9111, RFC 8246)

| Rule | Status | Item / reason |
|---|---|---|
| Versioned assets: `max-age=31536000`, `immutable` | covered | `static-cache` |
| `immutable` holds only while fresh (RFC 8246 §2) | covered | `static-cache` v3: `max-age=60, immutable` now fails (was a pass) |
| Unversioned assets revalidated (ETag / Last-Modified) or cached | covered | `static-cache` |
| HTML `no-cache` + validators | rejected | many good sites cache HTML at the CDN with `s-maxage` and revalidate; no single right header |
| No reliance on heuristic caching | partial | `static-cache` fails unhashed scripts and stylesheets with neither `Cache-Control` nor a validator; images and fonts without hashes aren't read |
| Compress text, not images | covered | `static-cache` (HTML, scripts, stylesheets ≥ 1.4 KiB) |
| `Vary: Accept-Encoding` | rejected | a CDN correctness detail with no speed effect a visitor sees |

### Images and fonts (web.dev)

| Guidance | Status | Item |
|---|---|---|
| AVIF/WebP | covered | `modern-images` |
| `srcset`/`sizes`, not oversized | covered | `modern-images` |
| Width and height on every image | covered | `image-dimensions` |
| Don't lazy-load the LCP image | covered | `lcp-image` |
| LCP image in the HTML | covered | `lcp-image` |
| font-display swap/optional/fallback | covered | `web-fonts` |
| WOFF2 only | covered | `web-fonts` (by the file's bytes) |
| Self-host fonts, subset | rejected as checks | advice with trade-offs; in the `web-fonts` recipe |
| Preload fonts | rejected | removed from Lighthouse 13 (preload-fonts); preload ignores `unicode-range` (web.dev) |

## 3. Changes in this branch

**Added** (all `should`, `runs_on: anonymous`, `cost: free`, strict fixtures: met, junk, and `na` where the script returns it):

| Item | Kind | Checks | Junk fixture |
|---|---|---|---|
| `lcp-image` | browser (home, mobile) | the browser's own LCP entry; if an image: named in the HTML as served (`src`, `srcset`, or a preload) and not `loading="lazy"`; text LCP is `na` | an `<img>` added by a script, eager |
| `image-dimensions` | browser (home + 2 sampled, scrolled) | every image in the flow has width and height attributes, or CSS that sets both (or one and an `aspect-ratio`), read from an undisplayed copy beside it | the home page sized, a template's lazy image below the fold with only `width:100%` |
| `web-fonts` | browser (home) | every loaded face's `font-display` is swap, fallback or optional; every font file is WOFF2 by its first bytes; no fonts is `na` | a TTF named `.woff2` and served as `font/woff2` |
| `redirects` | script | the home page from its address and from `www.` added or taken away: at most one redirect (Lighthouse fails at two) | two 301/308s in a row |

**Fixed or tightened:**
- `static-cache` v2 → v3 (tightened): `immutable` no longer passes on its own, a year's `max-age` is needed (RFC 8246 §2); scripts and stylesheets of 1.4 KiB or more must be compressed too (Lighthouse's text-compression rule, MDN). New junk fixture: `max-age=60, immutable`.
- `page-weight` v2 → v3 (loosened): 1,600 KiB, Lighthouse's own target, was 1,500 KiB with no source for the difference. The 400 KiB JavaScript budget stays, named as ours in the item.

**Editorial (no version bump):** sections on the sources of `cwv`, `ttfb`, `modern-images`, `static-cache`, `page-weight`; new sources for `cwv` (PSI's Core Web Vitals rule, the CrUX methodology), `ttfb` (Optimize TTFB), `modern-images` (Image performance), `static-cache` (MDN compression, RFC 9111, RFC 8246). The pack's description names what runs where.

**Fixed after the real-site run (§4):**
- `static-cache` v3 and `ttfb` v4 → v5 (fixed false positive): a firewall's challenge (`cf-mitigated`, `x-vercel-mitigated`, 429) is `error` ("couldn't measure"), never a slow or uncompressed site. `redirects` does the same.
- `static-cache` v3: a size in a file name (`180x180`, `1200x630`) is no longer taken for a content hash; the hash is the last run of letters and digits.
- `web-fonts`: a family whose `@font-face` rules only name `local()` fonts is left out.
- `lcp-image`: reads the HTML from inside the page, so a firewall that let the browser in can't hand the checker a challenge page instead; its evidence says what it saw ("names it in no `<img>` src or srcset and no preload"), not a guessed cause.
- `image-dimensions`: reads the CSS from the image itself (hidden for a moment), so every selector that matches it still does; a page with no images is `na`.

**Unchanged and why:** `third-party` (substance check on Chromium's own `renderBlockingStatus`, 3 pages, good junk fixture); `modern-images` (sniffs bytes with a browser's `Accept`); `ttfb` (cold, warm median and cache-busted, 800 ms from web.dev); `lighthouse` (nice, a diagnostic).

**Wording:** no item says "compliant", "certified" or "guaranteed"; evidence states what was measured.

## 4. Precision

The labels are the independent verifier's: each label the review proposed was re-checked live on 2026-12-12 from Slovakia, with curl for headers and TTFB and Chromium on a mobile viewport for the rest. Most checks were on home pages only, so a label resting only on a sampled sitemap page is "needs a person". No label was raised to reach a count. Verdicts:
- **confirmed:** the verifier saw what the label says.
- **disagrees:** the verifier saw the opposite.
- **needs a person:** the verifier couldn't settle it.

### The bar

A `must` ships as a must only with no false positive on at least 5 confirmed met and 5 confirmed not-met labels. Otherwise it ships as `should`, with a `severity` changelog entry: "back to must when it has the labels".

- **`cwv`** is the only `must` in the pack. It has no labels: there was no PSI key, so no field data was read, and none is invented. **It ships as `should` (pack v10, cwv v3).**
- Every other Fast item is already `should` (`lighthouse` is `nice`), so the bar doesn't bind them. Their labels below are for false positives.

### Labels by item (confirmed met / confirmed not met / confirmed na / disagrees / needs a person)

| Item | Met | Not met | na | Disagrees | Needs a person |
|---|---|---|---|---|---|
| `cwv` | 0 | 0 | 0 | 0 | none measured |
| `redirects` | 8 | 1: stripe.com (2 hops) | 0 | 0 | 3: wordpress.org/news, ikea.com/de/de (2 hops or 1, depending on the asset URL's slash); alza.sk (2 hops to m.alza.sk on a mobile UA, 1 on desktop) |
| `static-cache` | 6 | 3: heise.de, ikea.com, dm.de | 0 | 1: allbirds.com (false negative) → **fixed** | 2: sme.sk, alza.sk (a plain client gets a challenge; the check says `error`) |
| `ttfb` | 12 | 0 | 0 | 0 | 0 (the sample has no slow site) |
| `lcp-image` | 3: allbirds, stripe, ikea | 3: heise.de, bbc.com, alza.sk | 5 (text LCP) | 1: sme.sk (false positive) → **fixed** | 0 |
| `image-dimensions` | 5 (home) | 5: heise, alza, dm, stripe, sme | 1: example.com | 0 | 1: wordpress.org/news (the failing image is on a sampled post) |
| `web-fonts` | 7 | 4: nextjs, bbc, sme, alza | 1: example.com | 0 | 0 |
| `page-weight` | 4 | 8 | 0 | 0 | 0 |
| `modern-images` | 6 (home; example.com vacuous) | 3: sme, alza, dm (dm's evidence was wrong) → **fixed** | 0 | 0 | 3: gov.uk, wordpress.org/news (sampled pages), bbc.com (is a grey placeholder a content image?) |
| `third-party` | 9 (home) | 1: sme.sk | 0 | 0 | 2: stripe.com, alza.sk; decision 6c makes both "not met" by the rule, but they stay out of the confirmed count, since the verifier didn't label them |

### What the verifier found, and what changed

- **`lcp-image` on sme.sk, false positive: not the challenge, a rule bug.**
  - Run again with the challenge fix in place, the check still failed. The cause was the parser: the served HTML's `srcset` and preload `imagesrcset` write `…jpg 150w,https://…` with no space after the comma, and the check split candidates only on a comma followed by a space.
  - **Fix:** `srcsetUrls` in `just-standards/sdk/site` parses a srcset as the HTML standard does: a URL is a run of non-space characters, so Cloudinary's `w_100,h_100` stays whole.
  - **Tests:** a regression test from sme.sk's markup fails before the fix and passes after; the SDK has its own test. Live on 2026-12-12, sme.sk now passes ("in the HTML as served, not lazy, fetchpriority=high").
- **`static-cache` on allbirds.com, false negative.**
  - Only the first 4 unhashed scripts and stylesheets were read, so `/checkouts/internal/preloads.js` (`no-store`, no validator) was missed.
  - **Fix:** every unhashed script and stylesheet is read. Each is set up on its own, and a platform's file sits beside the theme's.
  - Hashed assets stay a sample of 6, a couple of each kind: one build names them and one rule caches them. The evidence now says "2 sampled of the 5 hashed assets" when it is a sample. Tests fail before and pass after.
- **`modern-images` on dm.de: right verdict, wrong evidence.**
  - The check fetched each image again and judged that response. Cloudinary's `f_auto` sent the checker a JPEG and the browser JPEG XL or WebP.
  - **Fix:** the browser's own response type decides the format. The checker's re-read bytes count only when it got the same variant, which still catches a PNG served as `image/webp`. An image the browser recorded no response for is listed apart and never counted as the browser's: `error` when nothing measured fails.
  - Oversizing now names CSS and device pixels, for example "1094×1094 shown at 112×112 CSS px (224×224 device px)". A test fails before and passes after.
  - **Live on dm.de:** still not met, now for what the browser got: 24 oversized images, and 6 round teaser images the browser itself received as PNG or JPEG on the sampled inner pages.

Raw results of the review's own run: `fast-precision-run-2026-12-12.ndjson` in the Stage 2 shared notes folder. The verifier's notes: `labels/fast.md` in the product-strategy session's scratchpad.

## 5. Engine and SDK needs

Done on this branch:
- **E-F1 and E-F2**, in the `psi` kind, `engine/core/checks/kinds/psi.ts`: decision 6a.
- **E-F6**, the DOM facade: the PR #75 review.
- **`srcsetUrls`**, in `just-standards/sdk/site`.

Still open:
- **E-F3 a `crux` check kind** (or `psi` field-only through the CrUX API): `chromeuxreport.googleapis.com/v1/records:queryRecord` (URL, then origin, `formFactor: PHONE`) would let `cwv` run on the anonymous scan without running Lighthouse.
- **E-F4 the lighthouse kind (row 8):** LCP breakdown, legacy and duplicated JavaScript, unused JS and CSS, bfcache, and layout-shift culprits beyond images, each as its own `should` or `nice` item.
- **E-F5 `Request` has no HTTP protocol:** recording CDP's `response.protocol` would let an item check HTTP/2 or HTTP/3.
- **E-F7:** `pages: [/]` resolves under the asset's own path, so fixtures need a trailing slash.
- **E-F8:** a `manual:` list asks for a test that expects `manual`. `lcp-image`'s list was dropped for this.
- **E-F9:** a firewall can let the browser in and challenge a plain `get`. `lcp-image` reads the HTML in the page; an SDK `htmlAsServed(page)` would serve every pack.
- **E-F10 (new):**
  - `firstOfSrcset` in `engine/sdk/web/site.ts` and `security/tls` split a srcset on every comma, which cuts Cloudinary URLs (`w_100,h_100`). They should use `srcsetUrls`; that is for the owners of those modules.
  - The browser kind could record the first bytes of image responses, so `modern-images` would never need to fetch an image again.

## 6. Decisions (owner, 2026-12-12)

Rule: take the answer the cited source supports. Where it is silent, take the one that never passes what it couldn't measure.

a. **`cwv` with no field data → `manual`, never pass, never fail.**
   - PSI About, "Core Web Vitals": with no LCP or CLS, "the page or origin-level aggregation cannot be assessed". "Real-user experience data": with too little origin data, PSI "will be unable to show any real-user experience data".
   - The CrUX methodology, "Eligibility", "Sufficiently popular": pages and origins under the popularity threshold "are not included". It says nothing about speed, so a low-traffic site isn't wrong for having no data.
   - **Not `na`:** the standard applies to every site. **Not `error`:** nothing broke. **Not the lab run:** a lab LCP isn't a field measure.
   - Implemented in the `psi` kind. With no field data for the page and the origin, or no LCP or CLS, the result is `manual`, and the lab LCP and CLS go in the evidence "for reference, not a field measure". With no INP, LCP and CLS decide and the evidence says so.
   - Tests: `kinds.test.ts` and `cwv/check.test.ts`, which fail before and pass after. The `lighthouse` item (lab only) is unchanged.
b. **`page-weight`'s 400 KB of JavaScript is our number, and the item says so.**
   - web.dev "Performance budgets 101", "Establish a baseline": its 170 KB covers all critical-path resources (compressed), as "good default numbers to get you started". The 170 KB of JavaScript in "Examples of budgets" is an example.
   - "Your first performance budget" gives a table (JS 100 KB on slow 3G) "as a starting point". No source states a JavaScript budget as a recommendation.
   - The 1,600 KB total stays Lighthouse's target ("Avoid enormous network payloads"). The title says "our 400 KB budget", and the why and the recipe say no source states one.
c. **A site's own CDN on another domain counts as third party.**
   - Lighthouse, "How the Lighthouse audit for third-party code fails": "A third-party script is any script hosted on a domain that's different to the domain" of the page. The cost being measured, a new connection before the first paint, is the same whoever owns the host.
   - Subdomains of the site's own domain stay first party.
   - stripe.com (`b.stripecdn.com`) and alza.sk (`*.rsc.cdn77.org`) are not met by this rule. The third-party recipe says so.
d. **`static-cache` keeps a year, so ikea.com's 249 days is not met.**
   - web.dev "HTTP caching", "Long-lived caching for versioned URLs": `max-age=31536000`.
   - Lighthouse "Serve static assets with an efficient cache policy", "How to cache static resources": "such as a year or longer".
e. **`image-dimensions` keeps no size floor, so icons count.**
   - web.dev "Optimize CLS", "Images without dimensions": "Always include width and height size attributes", with no exemption.
   - Lighthouse's unsized-images page answers 404, so what it skips couldn't be read and isn't assumed.

Still open, not part of this round:
1. **`ttfb` from where:** one location (Europe) for every site, or a region near the site's visitors.
2. **A desktop `cwv`:** once E-F3 is in.

## 7. Items for other areas

- `accessibility/viewport` already covers the "Optimize viewport for mobile" insight: no move.
- "Declare a character encoding" (Lighthouse insight) fits Trustworthy or Built well better than Fast.
- `seo/canonical-host` and `performance/redirects` both read the www/apex redirect: canonical-host asks that one host wins, redirects that it takes one hop. No overlap in what fails.
