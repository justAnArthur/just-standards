# Check-strength audit: notes (130 items; per-item rows in strength.tsv)

Counts: presence 26, format 42, substance 47, external 15. Scope: home-only 51, repo 40, sampled-pages 31, github 5, dns 2, all-sitemap 1.
Engine facts that shape many rows (core/expect.ts, core/checks/http.ts, crawl.ts):
- `select` expectations pass when ONE matching element satisfies them (`failures.includes(undefined)`), so a second junk tag does not fail and a clean tag hides a bad one.
- `follow` checks status, Content-Type header prefix and Content-Length only. No byte sniffing; a chunked response (no Content-Length) skips max_bytes; no minimum size.
- `crawl` = home + sitemap sample (default 20 pages, `spread` across the sitemap, first 5 child sitemaps). If the sitemap lists only the home page the crawl is 1 page. `unique` runs across that sample only.
- `min_length` on arrays (topics) counts elements, on strings counts chars; attributes are not trimmed (content=" " passes presence).
- `optional: true` + `not_matches` (seo/indexable) passes when the tag is absent.
- AI items (haiku, 12 items: hero, answers, entity-facts, prices-shown, rental-terms, company-identity, adr-info, hours-current, promo-freshness, copy-language, sites-map, content-source): page text is injected into the prompt, so text on the page can steer the verdict; non-deterministic; no second opinion.

## 1. Home-page-only checks whose recipe/why says "every page/response"
- security/frame-protection, csp, permissions-policy, referrer-policy: recipe says "every page/response"; check reads `/` only (header-level set on one route passes).
- website/security-headers: recipe "every response"; `/` only.
- website/viewport: recipe "every page"; `/` only.
- website/html-lang: recipe "every page's <html lang>"; `/` only.
- website/meta-basics: recipe "the home page (and every page the framework makes cheap)"; `/` only (seo/titles + seo/descriptions crawl, so partly covered).
- website/tls: mixed content looked for in home HTML only.
- accessibility/skip-link, keyboard-nav, reduced-motion: home only (why says "on every page").
- accessibility/accessibility-statement: recipe "footer, on every page"; home only.
- analytics/analytics-present: recipe "root layout so every page gets it"; home only.
- sharing/og-complete, twitter-card, og-image-size, website/og-image, og-video: home only; per-page OG is never checked (and og-video/og-image can be one image site-wide).
- performance/page-weight, third-party, modern-images, ttfb, static-cache, cwv-field, lighthouse: home only (no-console-errors samples 2 more).
- eu-consumer/consent-mode, cookie-consent, terms: home only (privacy-policy crawls).
- ai-visibility/server-rendered, ai-crawlers, entity-facts, website/hero, charset, llms-txt, content/footer-year, promo-freshness, robots-sitemap: home only by nature or by choice; footer-year and charset claim a site property.
- security/server-leak, exposed-files, i18n/unknown-locale: root only (acceptable for the latter two; server-leak varies per route).

## 2. Category / pack placement that looks wrong
- seo/image-alt: category accessibility, pack seo (also overlaps accessibility/axe image-alt rule).
- seo/hreflang: category i18n, pack seo (belongs in i18n pack next to locales-reachable; it also lacks the `siteOf` multilingual detection i18n items use).
- website/viewport: category accessibility, pack website; belongs with accessibility/axe (axe has meta-viewport).
- website/html-lang: category i18n, pack website -> i18n pack.
- website/llms-txt: category ai, pack website -> ai-visibility pack.
- website/og-image, og-video: category sharing, pack website -> sharing pack (sharing/og-complete + twitter-card + og-image-size are there).
- website/security-headers, tls: category security -> security pack.
- eu-consumer/email-auth, security-txt: category security -> security pack.
- website/charset: category content; it is HTML validity (scanners/html-valid sits next to it as "code").
- website/not-found: category ops; same concern as nextjs/error-pages (ops) and payload-www/cms-not-found (content).
- website/domain-expiry: category ops, scope dns/registrar; fine but nothing else in website is ops.
- website/icons, manifest, theme-color: brand; manifest and theme-color are PWA/UX, icons is branding: acceptable but split from ai-ready/brand-assets.
- nextjs/next-script: category performance; nextjs/image-config and env-vars: security; nextjs/error-pages: ops. Mixed categories inside a framework pack (the pack mixes framework conventions with SEO/perf/security).
- scanners/*: pack by tool, categories code/security. observatory and secrets-history duplicate the security pack and repo/no-env; scanners/html-valid is code but checks served pages.
- performance/no-console-errors: category performance; it is a quality/functional check.
- performance/modern-images vs nextjs/next-image vs content/broken-images: image concerns spread over three packs.
- content/contact-reachable (conversion) vs local-business/map-link (conversion) vs eu-consumer/company-identity (legal).
- repo/license: category legal; repo/gitignore: code; repo/no-env: security, overlapping scanners/secrets-history.
- seo/canonical-self, url-hygiene vs website/canonical-host, robots-sitemap, sitemap-health, meta-basics: seven SEO-ish items scattered over two packs.
- local-business/hours-current (content) and content/promo-freshness (conversion): same "stale content" idea, different packs/categories.

## 3. Check helpers duplicated across check.ts files (candidates for core helpers)
- `pagesFor(url|ctx)` defined in 7 files: ai-visibility/answers, ai-visibility/entity-facts, eu-consumer/adr-info, eu-consumer/company-identity, local-business/hours-current, rental/prices-shown, rental/rental-terms (each builds a page list and then calls `askAbout`).
- `probe` (browser page probe) in 9 files (accessibility/keyboard-nav, reduced-motion, skip-link; eu-consumer/consent-mode, cookie-consent; performance/modern-images, third-party; plus function name `probe` in security/exposed-files and seo/internal-links meaning something else); the dismiss-consent + scroll preamble is repeated (skip-link, keyboard-nav, modern-images).
- `imagesOf` in content/broken-images and seo/image-alt (two different img parsers).
- `linksOf` in content/contact-reachable and seo/internal-links (eu-consumer/links.ts has a third).
- `isHome` in i18n/switcher-keeps-page and website/not-found (shared.ts of seo has a third, imported by breadcrumbs).
- `problemOf` in content/broken-images and i18n/locales-reachable; `problemsOf` in content/contact-reachable and i18n/switcher-keeps-page.
- `judge` in content/footer-year and website/domain-expiry (different meaning, same name; both take `now`).
- `decoded` (safe decodeURIComponent) in content/promo-freshness and seo/url-hygiene.
- `short` (path/URL truncation for evidence) in performance/modern-images, scanners/html-valid, seo/image-alt; `describe` in scanners/dependency-vulns, html-valid, secrets-history.
- `registry` (npm registry fetch of latest) in nextjs/framework-current and payload-www/toolkit-current.
- Constants/idioms: `SECOND_LEVEL` (co/com/org...) in website/canonical-host and domain-expiry (also `otherHost`/`registrable`); `DAY`/MIN_DAYS in tls + domain-expiry; `SHOWN`, `CONCURRENCY` (4 files) re-declared everywhere; `readUpTo`/`head` body-reader in sharing/og-image-size and security/exposed-files; `imageSize` lives in og-image-size but is imported by ai-ready/brand-assets (cross-pack import from an item file).
- The "fetch asset.url, catch -> error, status != 200 -> error (or challenged())" preamble is repeated in charset, manifest, footer-year, promo-freshness, analytics-present, tls, og-image-size, accessibility-statement, ai-visibility/server-rendered, performance/static-cache and ttfb; only the `http` kind centralises it. A core `homePage(ctx)` returning Page|Outcome (seo/shared `htmlPages`, security `home`, rental `homeOf` already do variants) would remove it.
- Cross-pack imports that signal missing core helpers: seo items import `../../shared.ts` (htmlPages, pool, some), content imports ai-visibility/seo helpers, eu-consumer/links.ts and ai-visibility/pages.ts are pack-local copies of the same link-finding logic.

## 4. Checks that cannot fail in practice, or fail always; test gaps
Cannot (or hardly) fail:
- seo/hreflang: no hreflang tags on any crawled page => pass ("single-language site"), even when i18n detects several locales.
- seo/breadcrumbs: no inner pages crawled => pass; a sitemap that lists only the home page disables every `crawl`-based item (titles, descriptions, one-h1, canonical-self, indexable, image-alt, internal-links, no-placeholder, contact-reachable, privacy-policy) down to a 1-page sample.
- i18n/switcher-keeps-page: no switcher links in HTML => pass (client-side switchers invisible).
- content/footer-year: no copyright notice => pass.
- eu-consumer/consent-mode: no Google tag => pass; eu-consumer/cookie-consent: no banner and no known tracker => pass (tracker list is a fixed dictionary).
- performance/static-cache: no hashed assets => pass; performance/third-party: only render-blocking.
- security/cookie-flags: anonymous GET sets no cookies => pass.
- nextjs/no-segment-config: passes unless cacheComponents is on; nextjs/proxy: passes when neither file exists; nextjs/error-pages passes with an empty not-found component.
- website/domain-expiry: any *.vercel.app/github.io/netlify.app host passes without a lookup.
- website/sitemap-health: sitemap with one valid URL passes.
- scanners/lint-clean, typecheck-clean: pass if the repo's own `lint`/`typecheck` script exits 0, so `"lint": "true"` passes; the check never looks at what ran.
- scanners/dependency-vulns: repo without package.json => pass ("no npm dependencies"), non-npm ecosystems never audited.
- scanners/observatory: grade floor is an env var (STANDARDS_OBSERVATORY_GRADE) that can be lowered to F.
Always (or nearly always) fail / cannot be met:
- seo/titles and seo/descriptions `unique: true` fail on any site whose templates repeat a title/description across 20 sampled pages (e.g. pagination, locale clones): fails for legitimate sites.
- website/og-video fails for all sites that do not publish a video (it is a nice-to-have shipped as a check; confirm `applies_when`).
- eu-consumer/cookie-consent: first-layer "reject" button is required on every banner (Cookiebot "Customize" layouts fail by design).
- scanners/secrets-history: errors (not fails) for any asset without `path`; same for nextjs items run without a local checkout (error, not pass).
Missing per-item tests (no check.test.ts, script/browser kinds): accessibility/accessibility-statement, keyboard-nav, reduced-motion, skip-link; ai-visibility/answers; eu-consumer/adr-info, consent-mode, cookie-consent; performance/modern-images, third-party; rental/prices-shown; scanners/lint-clean, typecheck-clean; website/sitemap-health. (All 5 browser-probe items have none; the probe logic runs in page.evaluate and is only covered by core/browser.test.ts.)
Declarative items: only website/viewport, eu-consumer/email-auth and ai-ready/design-system have a check.test.ts; the other ~35 declarative items (og-complete, og-image, og-video, meta-basics, security-headers, referrer-policy, permissions-policy, structured-data, html-lang, theme-color, icons, robots-sitemap, llms-txt, twitter-card, all crawl items, all psi/browser-expect items, all repo/github items) have no per-item test: their regexes (HSTS max-age digits regex, referrer-policy list, robots Disallow regex, theme-color named-colour regex, structured-data @type allow-list) are untested against junk or edge values. core/expect.test.ts covers the matchers generically only.
