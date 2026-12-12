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

### `cwv` (the only must): not measured

The bar asks for at least 5 met and 5 not-met real labels with zero false positives. It couldn't be run on 2026-12-12:
there is no PSI key in this workspace, and PageSpeed Insights' shared keyless quota answered "Quota exceeded … Queries per day".
- **Status:** needs the `psi-key` (or the CrUX API, E-F3) and a person to confirm labels.
- **Known false-positive source without running it:** E-F1 (lab fallback judged against field thresholds). Until E-F1 lands, `cwv` doesn't meet the bar on sites with no CrUX data.
- **How to label:** the label is PSI's own Core Web Vitals assessment for the page or origin (all three good at p75; INP may be missing). Proposed corpus: the 12 sites below plus 3 small business sites without CrUX data (the E-F1 case).

### The anonymous items on 12 real sites (agent-proposed labels; a person confirms)

Run 2026-12-12 from this Mac (Slovakia), mobile viewport, against the code in this branch. Sites: sme.sk, heise.de, nextjs.org, gov.uk, allbirds.com, wordpress.org/news, bbc.com, example.com, alza.sk, stripe.com, ikea.com/de/de, dm.de: news, government, framework docs, Shopify, WordPress, e-commerce (DE, SK), static.

None of these items is a `must`, so the bar doesn't bind them. The run's purpose was to find false positives before the free scan shows these items.

| Item | Met | Not met | Not applicable | False positives found → fixed | Open (needs a person) |
|---|---|---|---|---|---|
| `redirects` | 11 | 1: stripe.com (`www.stripe.com` → `stripe.com` → `/en-sk`, 2 redirects) | 0 | none | — |
| `static-cache` | 9 | 3: dm.de (HTML uncompressed; `/scripts/head.js` `no-cache` with no validator), ikea.com (hashed scripts `max-age=21486820`, about 249 days), heise.de (hash-named images `max-age=7200, private`) | 0 | `apple-touch-icon-180x180.png` read as a content hash (heise.de) → fixed, a size isn't a hash | ikea: 249 days is under the item's year; heise: is `-6916fa7f900bf022.jpeg` a content hash? |
| `ttfb` | 12 (slowest: stripe.com 237 ms cold, 332 ms warm) | 0 | 0 | none | no not-met site in the sample |
| `lcp-image` | 3: allbirds, stripe, ikea (ikea with `fetchpriority`) | 4: heise.de (`<a-img>` custom element; the raw HTML names another URL than the one the script loads, read by hand), bbc.com (`loading="lazy"` on the LCP image), alza.sk (CSS background, no preload), sme.sk | 5 (text LCP): nextjs, gov.uk, wordpress, example, dm | the first version re-fetched the HTML with the checker's `get`; sme.sk answered it with a Cloudflare challenge page → fixed, the HTML is read from inside the page | sme.sk: the checker can't read its HTML outside the browser to confirm by hand |
| `image-dimensions` | 5: nextjs, gov.uk, allbirds, bbc, ikea | 6: heise.de (11 SVG icons, 11–17 px), alza.sk (32, energy-label SVGs), dm.de (9 small graphics), stripe.com (1 PNG), sme.sk (1 weather icon), wordpress.org (1 audio icon on an old post) | 1: example.com | the first version read the CSS from a copy of the image; selectors by id or position would miss it → fixed, the image itself is read | small icons (11 px): the rule has no size floor, as web.dev has none; a person may want one |
| `web-fonts` | 7 | 4: nextjs.org (Geist Mono `block`), bbc.com (Reith `block`), sme.sk (Material Icons, Open Sans `block`), alza.sk (Roboto `auto`) | 1: example.com | next/font's and BBC's `… Fallback` faces (`local()` only, nothing downloaded) were counted → fixed | icon fonts on `block` (sme.sk): Lighthouse flags them too |
| `page-weight` | 4: gov.uk 201 KB, heise 860 KB, wordpress 910 KB, example | 8: nextjs (JS 696 KB), sme 2,965 KB, allbirds 7,089 KB, bbc 3,183 KB, alza 3,853 KB, stripe 3,132 KB, ikea 6,758 KB, dm 4,941 KB | 0 | none | — |
| `modern-images` | 6 | 6: gov.uk (1 PNG), wordpress (2 oversized PNGs), bbc (`grey-placeholder.png`), sme, alza, dm (JPEG) | 0 | — | bbc.com: a placeholder PNG counted as a content image |
| `third-party` | 9 | 3: sme.sk (`googleadservices.com/pagead/conversion.js`), stripe.com (`b.stripecdn.com` stylesheets), alza.sk (`*.rsc.cdn77.org` stylesheets) | 0 | — | stripe and alza: their own static assets on a CDN host of another domain. By the item's words (another host holds the render) they are findings; a person may call them first-party |

Raw results (one JSON line per site and item, both runs): `fast-precision-run-2026-12-12.ndjson` in the Stage 2 shared notes folder.

## 5. Engine and SDK needs (for the engine session; nothing changed here)

- **E-F1 (blocks `cwv` reaching the bar) `engine/core/checks/kinds/psi.ts` lines 86–94:** with no field data for the page or the origin, the `field` check judges Lighthouse's lab LCP and CLS against the field thresholds. PSI's own rule ("Core Web Vitals", PSI About) is that such a page can't be assessed, and a lab LCP on a simulated Moto G4 is often over 2.5 s for sites whose visitors are fast: a false "not met" on a `must`. Fix: a `field` check without field data returns `na` with the reason ("no Chrome field data: too few visits for CrUX", the CrUX methodology's "sufficiently popular"), lab numbers in the evidence as notes. Test: an answer with neither `loadingExperience.metrics` nor `originLoadingExperience.metrics` is `na`, never `fail`. (`manual` is the alternative if the owner prefers it listed for review.)
- **E-F2 `psi.ts` `measure`:** a metric the answer lacks is silently skipped. Per PSI: INP missing → judged on LCP and CLS, and the evidence should say "INP: no data"; LCP or CLS missing → not assessable (`na`, as E-F1). Today a page with only CLS in the field can pass.
- **E-F3 a `crux` check kind (or `psi` field-only through the CrUX API):** `chromeuxreport.googleapis.com/v1/records:queryRecord` (URL, then origin, `formFactor: PHONE`) answers in about 200 ms without running Lighthouse, so `cwv` could run on the anonymous scan with our key, within its per-minute quota. PSI stays for lab data until row 8.
- **E-F4 the lighthouse kind (row 8)** covers the missing lab rows: LCP breakdown, legacy and duplicated JavaScript, unused JS/CSS, bfcache, layout-shift culprits beyond images. Each becomes its own `should` or `nice` item, never a must (lab).
- **E-F5 `engine/core/checks/web/browser.ts` `Request`:** no HTTP protocol. Recording it (CDP `Network.responseReceived` `response.protocol`) would let one item check HTTP/2 or HTTP/3 (Modern HTTP insight).
- **E-F6 the DOM facade `engine/core/checks/web/dom.ts`:** three items declare what it lacks themselves: `PerformanceObserver` (largest-contentful-paint), `document.fonts` (FontFace `display`, `status`), `document.styleSheets` with `CSSFontFaceRule`, in-page `fetch` and `location`, and `removeAttribute` on elements. They belong in the facade.
- **E-F9 re-reading a page after a browser visit:** a firewall can let the browser in and still challenge the checker's plain `get` (sme.sk answered `get` with a 403 `cf-mitigated: challenge` "Security Verification" page). `lcp-image` first judged that page and reported a false "not met"; it now reads the HTML from inside the page. Any pack that pairs a browser visit with a `get` of the same page has the same risk; the SDK could offer `htmlAsServed(page)` for probes.
- **E-F7 (known, Found note 7):** a browser check's `pages: [/]` resolves under the asset URL's own path, so fixtures need a trailing slash (`/none/`).
- **E-F8 `standards validate` and `manual:`:** a `manual:` list asks for a test that expects the `manual` state (Lawful's E3). `lcp-image` had "the LCP element is the image a visitor should see first" on its list; it was dropped to keep validate clean. It belongs back once the rule asks for the list only when the script returns `manual`.

## 6. Open questions for the owner

1. **`cwv` is a `must` that can't reach the precision bar today**: no PSI key here and the keyless quota was spent (2026-12-12), and E-F1 makes it fail low-traffic sites on lab numbers. Keep it out of the first release (shown as a field-data item on saved sites only), or ship it once E-F1 lands and the 10 labels are measured with our key?
2. **No field data:** `na` (doesn't apply: no real-visitor data to judge) or `manual`?
3. **`ttfb` from where:** the checker's location decides the cold request (DNS, TLS); a US-hosted site checked from Europe pays the ocean. Keep 800 ms for every site, or measure from a region near the site's visitors?
4. **`page-weight` 400 KiB of script:** web.dev's example is 170 KB. Keep ours (lenient, fewer findings) or follow the example?
5. **A desktop `cwv`:** worth a second item once the CrUX API is in (E-F3)?
6. **`third-party` and a site's own CDN:** stripe.com's `b.stripecdn.com` and alza.sk's `*.rsc.cdn77.org` serve their own stylesheets. Keep them as findings (another host does hold the render), or treat a host as first-party when it serves the site's own build (an entity map such as Lighthouse's third-party-web, an SDK addition)?
7. **`static-cache` "a year":** ikea.com's hashed scripts are cached about 249 days. Keep the year (web.dev's number), or accept any `max-age` of 180 days or more?
8. **`image-dimensions` and tiny icons:** a size floor (say 24 px) or none, as now?

## 7. Items for other areas

- `accessibility/viewport` already covers the "Optimize viewport for mobile" insight: no move.
- "Declare a character encoding" (Lighthouse insight) fits Trustworthy or Built well better than Fast.
- `seo/canonical-host` and `performance/redirects` both read the www/apex redirect: canonical-host asks that one host wins, redirects that it takes one hop. No overlap in what fails.
