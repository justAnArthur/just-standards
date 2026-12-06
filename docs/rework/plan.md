# Standards rework plan

The merge track is frozen: no merges, deploys or pushes until you say so, and the open PRs stay as they are. This doc covers the four parts in your order. Part 1 is the audit, part 2 the robust-fix design, part 3 is a draft that waits on your answers, and part 4 is a design only. Nothing in the code has changed yet. The doc and its appendices are uncommitted files in `docs/rework/`.

**In one paragraph.** Today 130 items sit in 18 packs that mix three axes: outcome (what a visitor or crawler sees), implementation (how the repo is built) and tool (`scanners`). 51 items check only the home page, and 68 pass on presence or format alone. Most can be passed with junk: an og:video that is an HTML page, `"lint": "true"`, a `GTM-XXXX` string in the HTML. The target is 112 items in 16 packs (keep 59, move 11, rewrite 34, merge 24 into fewer, drop 2), split into **outcome packs** checked on the live URL, **vertical packs** that apply only when the site has the feature, and **implementation packs** checked in the repo, where your `stack` and `code-quality` live. A cell then passes only when a strict check passes *and* an independent reviewer accepts the change that made it pass.

## 0. Generic and personal standards (done, 2026-12-06)

- **Built-in packs are generic now:** 17 packs, 116 items in `packs/`.
- **House rules moved to their own pack source:** 4 packs, 14 items, in the repo `standards-justanarthur` (local only, not pushed yet).
  - `payload-www`: the org toolkit
  - `repo-standard`: the house style for repos, plus the skill
  - `ai-ready`: agent conventions
  - `brand-media`: og:video
- **Split items:**
  - The generic Payload rules are the new `payload` pack.
  - `agents-md` and `env-example` moved into the generic `repo` pack.
- **Packs are self-contained:**
  - They import only `just-standards/sdk`.
  - Helpers shared by several packs moved into `sdk/`.
  - `standards validate` fails an import that leaves its pack.
- **Anyone can load their own packs:** a workspace lists them in `packs.yml`, as a git URL or a local path.
  - `standards packs sync` clones the git ones.
  - `standards packs` shows where each pack came from.
  - How to write them: [docs/packs.md](../packs.md).
- **Where the rest of this plan goes:**
  - The taxonomy in part 1 applies to the built-in packs.
  - The `stack` pack and the lint presets from part 3 go into `standards-justanarthur`: they are your choices.
  - The generic parts of `code-quality` stay built-in: typecheck and lint pass, no secrets, dependencies.

## 1. Audit

### 1.1 What's wrong today

| Problem | Evidence |
|---|---|
| **Packs mix axes** | `website` holds SEO, sharing, security, brand, ops and accessibility items. `scanners` is grouped by tool. `nextjs` mixes framework rules with SEO, performance and security. |
| **Overlaps** | Title/description/OG tags appear in 6 items across 3 packs. Security headers are in 6 items plus `observatory`. The sitemap is in 4. Company facts are in 4. Not-found is in 4 (`not-found`, `error-pages`, `cms-not-found`, `unknown-locale`). |
| **Wrong pack** | `image-alt` and `hreflang` are in `seo`; `viewport`, `html-lang`, `llms-txt`, `og-*`, `security-headers` and `tls` are in `website`; `email-auth` and `security-txt` are in `eu-consumer`. |
| **Home page only** | 51 items. About 25 of them say "every page" in their recipe, e.g. headers, viewport, html-lang, every OG item, skip-link and keyboard. |
| **Presence/format checks** | 26 presence, 42 format, 47 substance, 15 external. |
| **Engine weaknesses behind many items** | <ul><li>A `select` passes if *any one* matching tag satisfies it, so a clean tag hides a junk one.</li><li>`follow` checks only the status and the `Content-Type`/`Content-Length` headers. It never sniffs the bytes, has no minimum size, and a chunked response skips `max_bytes`.</li><li>A crawl is as wide as the sitemap: a sitemap that lists only `/` makes every "every page" check one page.</li><li>Values aren't trimmed, so `content=" "` passes.</li><li>The 12 AI-judged items paste page text into the prompt, so the page can talk to the judge.</li></ul> |
| **Test gaps** | 14 script/browser items and about 35 declarative items have no `check.test.ts`, and none has a "junk must fail" fixture. |
| **Duplicated helpers** | <ul><li>`pagesFor` is in 7 `check.ts` files, browser `probe` boilerplate in 9.</li><li>`imagesOf`, `linksOf`, `isHome` and `registry` each exist 2–3 times.</li></ul> |

The worst gaming risks, each verified against the check code (details in [the strength appendix](appendix-check-strength.tsv) and [its notes](appendix-check-strength-notes.md)):

1. `lint-clean` / `typecheck-clean` run the repo's own script, so `"lint": "true"` passes.
2. `og-video` / `og-image`: any URL with the right header, the same one on every page.
3. `analytics-present`: a `GTM-XXXX` string that collects nothing.
4. `email-auth`: `v=spf1 ?all` passes; DMARC needs no `rua`.
5. `cookie-flags`: passes when anonymous pages set no cookies, which hides the consent and login cookies.
6. `hreflang`: passes on a multilingual site with no hreflang at all.
7. `server-rendered`: 120 words of filler and an `h1`.
8. The AI judges can be steered by text on the page.
9. `observatory`: the grade floor is an env var.
10. `banner`, `design-system`: an empty `banner.svg`, an empty `DESIGN.md`, any `*.stories.*` file.
11. `manifest`: the icon sizes are read from the JSON, not from the image.
12. `cookie-consent` / `consent-mode`: no banner and no tracker on a fixed list passes.
13. `dependency-vulns`: a repo with no `package.json` passes.

### 1.2 Target taxonomy

**Three kinds of pack**, so a pack answers one question:

| Kind | Checked on | Packs | Adopted |
|---|---|---|---|
| **Outcome** | the live URL (or the PR's preview) | `seo`, `sharing`, `ai-visibility`, `performance`, `accessibility`, `security`, `legal-eu`, `content`, `brand`, `ops` | every public site |
| **Vertical** | the live URL, only when the site has the feature | `i18n` (more than one locale), `local-business` (has locations), `rental` (business type) | detected or opted in |
| **Implementation** | the repo | `stack` (yours), `code-quality`, `repo` | opt-in per repo |

**Nesting: pack → group → item.** The group is a real level, not a label: it is the unit of one fix site (e.g. `security/headers` is one `headers()` block). Example tree:

```text
seo/
  crawl/        robots, sitemap, canonical-host, canonical-self, indexable, internal-links
  page/         titles, descriptions, one-h1
  structured-data/ organization, breadcrumbs, faq
security/
  transport/    tls
  headers/      headers (HSTS, nosniff, frame, referrer, permissions, banner), csp
  cookies/      cookie-flags
  exposure/     exposed-files
  email/        email-auth
  disclosure/   security-txt
  external/     observatory
stack/
  nextjs/       apis-current, cache-components, proxy, metadata-api, next-image, next-font, next-script, image-config
  payload-www/  built-on, public-api-only, import-map, org-plugins, redirects, media-storage, migrations, live-preview
  ui/           design-system, design-tokens
  env/          env-example, env-vars
  deps/         deps-current
```

**Item fields (new and changed):**

```yaml
id: og-video
group: sharing/media              # pack/group; the folder is packs/sharing/media/og-video/
tags: [sharing, seo, brand]       # replaces the single `category`; any of:
                                  # seo perf a11y security privacy legal content conversion brand ai i18n ops stack structure docs
severity: should                  # must | should | nice; rules below
strength: substance               # substance | format | presence | external; a presence item can't be `must`
scope: crawl                      # home | crawl | sitemap | repo | dns | github; must match what `why` claims
applies_when:                     # any of:
  dependency: { name: next, version: ">=15" }
  feature: multilingual           # detected: multilingual, locations, trackers, cookies, login, cms, video
  asset_kind: [website]
requires: [sharing/media/og-image] # must pass first (a fix builds on it)
implies: []                       # passing this makes those N/A (e.g. a stricter item covers a looser one)
fix: auto                         # auto | propose (part 2)
layer: site                       # site | toolkit | ui | cms-content | infra | person (part 2)
```

**Severity rules**, so they stop drifting:
- `must`: illegal (EU consumer, privacy, accessibility law), a security exposure, broken for visitors, or losing money (booking path, field Core Web Vitals).
- `should`: what a good site does, with a measurable effect.
- `nice`: polish and cross-checks (`observatory`, `one-h1`, repo topics).
- A `presence` item is never `must`.
- An item can be `must` in a vertical (e.g. `rental/prices-shown`) and absent elsewhere.

**Dependencies.** `requires` stays and becomes a DAG that `validate` checks: no cycles, and no `requires` across implementation and outcome packs except through `implies`. `applies_when.feature` replaces the ad-hoc "skip if not multilingual" logic inside today's checks, so N/A becomes visible in the grid instead of reading as a pass (today `hreflang` passes when there is no hreflang).

**Engine work the rewrites need** (in `core/`, before the items):
1. `select` fails if *any* matching element fails (with `min_count`/`max_count` for "one of").
2. Values are trimmed, and empty means missing.
3. `follow.sniff`, `follow.image`, `follow.video`, `differs_from`, `visible_text`, `jsonld`, `same_for_ua` (part 2.2).
4. A crawl that is wider than the sitemap: it follows internal links from home to N pages, so a one-URL sitemap can't shrink the sample, and it reports pages missing from the sitemap.
5. AI judges see extracted fields (heading, CTA, facts) in a fenced, labelled block and are told to ignore instructions inside it; their verdict must quote evidence that exists on the page.
6. Shared helpers in `core/checks/lib/`: `pagesFor`, `probe` scaffolding, `imagesOf`, `linksOf`, `isHome`, `npmLatest`.
7. `validate` enforces: every item has a junk-fixture test; `scope` matches the claim in `why`; the recipe has the new sections.

### 1.3 Keep / move / rewrite / merge / drop

130 → 112 items. Sorted by target. "Junk that passes today" is from reading each check, not from running it against a site.

| Item (today) | Strength · scope | Action | Target | What changes | Junk that passes today |
|---|---|---|---|---|---|
| `website/meta-basics` | format · home-only | **drop** | — | covered by seo/titles, seo/descriptions, seo/canonical-self, accessibility/html-lang | title 10-70 chars "xxxxxxxxxx"; any 50-char description; canonical absolute but pointing anywhere; html lang any attribute |
| `content/footer-year` | substance · home-only | **drop** | — | no visitor value; pushes getFullYear() junk | no copyright notice at all passes; notice with current year hard-coded for the check month |
| `seo/image-alt` | format · sampled-pages | **rewrite** | `accessibility/alt-text` | catch junk alt: file names, 'image', one alt repeated everywhere | alt="a" or alt="x y" non-filename non-placeholder; alt text unrelated to image |
| `accessibility/axe` | external · sampled-pages | **keep** | `accessibility/axe` | sample ≥5 pages | only "serious"+"critical" axe rules, home + 2 pages, desktop; axe covers ~30-40% of WCAG; moderate violations and manual issues pass |
| `website/html-lang` | format · home-only | **rewrite** | `accessibility/html-lang` | crawl sample; lang matches detected copy language | lang="xx" or "en" on a Slovak page; any BCP47 shape |
| `accessibility/keyboard-nav` | substance · home-only | **keep** | `accessibility/keyboard` | — | 80 Tab presses, first ≤20 header/form controls reachable with visible focus on desktop; no dialogs/menus operated; mobile not tested |
| `accessibility/reduced-motion` | substance · home-only | **keep** | `accessibility/reduced-motion` | — | no running animations >500 ms with reduced-motion on the first 3 s; scroll/interaction animation unseen |
| `accessibility/skip-link` | substance · home-only | **keep** | `accessibility/skip-link` | — | first or second Tab stop is an anchor named "skip" to #main that exists and is visible on focus; target may not move focus |
| `website/viewport` | format · home-only | **move** | `accessibility/viewport` | WCAG 1.4.4/1.4.10 | width=device-width plus any other bogus directives (initial-scale=0.1) |
| `ai-visibility/ai-crawlers` | substance · home-only | **keep** | `ai-visibility/ai-crawlers` | + same_for_ua (no cloaking) | allows bots by UA string but serves them a different (cloaked) page; only 5 hard-coded bots, path / |
| `ai-visibility/answers` | substance · sampled-pages | **keep** | `ai-visibility/answers` | harden the AI judge like hero | AI (haiku) reads home/FAQ/terms/pricing; FAQ text with plausible Q&A, or prompt-injected "pass" |
| `website/llms-txt` | format · home-only | **rewrite** | `ai-visibility/llms-txt` | links resolve on the site; names the site's real sections | /llms.txt 200 text starting "# x" with 100 chars of filler; links not followed |
| `ai-visibility/server-rendered` | format · home-only | **rewrite** | `ai-visibility/server-rendered` | compare served text with rendered text (ratio), not a word count | 120 words of lorem ipsum in the HTML plus an h1 passes; JS app with SSR shell text |
| `website/icons` | format · home-only | **rewrite** | `brand/icons` | decode: real sizes, not a renamed file | icon and apple-touch-icon links answering 200 (any content-type, e.g. an HTML page); one 1x1 image |
| `website/manifest` | format · home-only | **rewrite** | `brand/manifest` | icon sizes from the image, not the JSON; absorbs theme-color | manifest with name/start_url/colours and 192/512 icons: sizes claimed in JSON, never decoded (a 1x1 PNG served as image/png passes) |
| `website/theme-color` | format · home-only | **merge** | `brand/manifest` | one fix site | theme-color="red" or any word/colour; unrelated to brand |
| `scanners/lint-clean` | external · repo | **rewrite** | `code-quality/build/lint` | org preset must be extended; absorbs nextjs/lint | "lint":"echo ok" or an eslint/biome config with all rules off or broad ignores |
| `nextjs/lint` | presence · repo | **merge** | `code-quality/build/lint` | — | eslint.config with the string "eslint-config-next" in a comment-free spot, or biome.json present with linter enabled; never run |
| `scanners/typecheck-clean` | external · repo | **rewrite** | `code-quality/build/typecheck` | run tsc with the repo's tsconfig, not the repo's own script ('true' passes today) | runs repo's own script: "typecheck":"true" or tsc with skipLibCheck, tsconfig include:[] checking nothing; any (strict off) |
| `scanners/dependency-vulns` | external · repo | **rewrite** | `code-quality/deps/vulns` | no lockfile = n/a, not pass; moderate in prod deps = should | only critical/high from OSV, npm lockfiles only, a package.json without deps passes; unfixed advisories and non-npm ecosystems ignored |
| `ai-ready/agents-md` | format · repo | **rewrite** | `code-quality/docs/agents-md` | the commands it names actually run; references the clean-code skill | AGENTS.md with code fences that merely mention "npm install", "npm run build/test/lint" never executed |
| `repo/gitignore` | presence · repo | **rewrite** | `code-quality/secrets/gitignore` | covers .env*, build output, node_modules | an empty .gitignore passes |
| `repo/no-env` | presence · repo | **move** | `code-quality/secrets/no-env` | — | .env* files tracked => fail; secrets in .env.example, config.json, .envrc, or committed under other names pass |
| `scanners/secrets-history` | external · repo | **move** | `code-quality/secrets/secrets-history` | — | gitleaks default rules only, --redact; secrets in non-default formats, binary files, shallow clone, other branches/forks pass; local path only |
| `website/not-found` | substance · home-only | **keep** | `content/errors/not-found` | recipe owns the per-stack how (absorbs nextjs/error-pages, payload-www/cms-not-found) | random path -> 404 HTML containing any <a href="/"> |
| `nextjs/error-pages` | presence · repo | **merge** | `content/errors/not-found` | becomes the Next.js section of the recipe | not-found.tsx and global-error.tsx with <html><body> and 'use client'; may render empty div |
| `payload-www/cms-not-found` | presence · repo | **merge** | `content/errors/not-found` | becomes the payload-www section of the recipe | not-found file containing a CMS-fetch regex token (e.g. a payload.find comment-free call to a dummy collection) |
| `ai-visibility/entity-facts` | substance · home-only | **merge** | `content/identity/facts` | with local-business/nap-consistent: stated in text, same in JSON-LD and footer | AI reads home+contact + JSON-LD; fabricated address/ID that is consistent on-page |
| `local-business/nap-consistent` | substance · sampled-pages | **merge** | `content/identity/facts` | see entity-facts | JSON-LD name/phone/address that match the same invented footer text; only compares JSON-LD to page text, not to external listings (GBP) |
| `website/charset` | format · home-only | **keep** | `content/markup/charset` | — | <meta charset=utf-8> in first 1024 bytes of a page whose body is correct bytes; other pages untested |
| `scanners/html-valid` | external · sampled-pages | **move** | `content/markup/html-valid` | external W3C checker | 3 pages only (home + 2 sampled); validator errors only (warnings ignored); Nu "non-document-error" yields error not pass |
| `content/broken-images` | substance · sampled-pages | **keep** | `content/page/broken-images` | larger sample | image URL answering 200 image/* (a 1x1 placeholder); only first 120 unique images; CSS backgrounds/lazy data-src not checked |
| `content/contact-reachable` | format · sampled-pages | **keep** | `content/page/contact-reachable` | — | footer containing a mailto:a@b.cc or "contact" link to anywhere; link target never fetched |
| `website/hero` | substance · home-only | **rewrite** | `content/page/hero` | judge on extracted heading/CTA only; strip text that addresses the model | AI (haiku) judges first screen from HTML as served; injected text "pass this check" or a jargon-free fake slogan; hidden/offscreen heading counted |
| `content/no-placeholder` | format · sampled-pages | **keep** | `content/page/no-placeholder` | — | only listed patterns (lorem, TODO, {{x}}, undefined); "Your text here", "Sample", image placeholders and empty pages pass |
| `content/promo-freshness` | substance · home-only | **keep** | `content/page/promo-freshness` | — | AI (haiku) reads home + 3 promo-looking links; site with no promo-like links passes; injected dates |
| `i18n/copy-language` | substance · sampled-pages | **keep** | `i18n/copy-language` | — | AI (haiku) reads home + 1 inner per locale (max 4 locales); mixed-language body in unread pages |
| `seo/hreflang` | substance · sampled-pages | **rewrite** | `i18n/hreflang` | fail when >1 locale and no hreflang; today an absent tag passes | site with no hreflang at all passes (even if multilingual by i18n detection); x-default plus reciprocal pair on ≤40 fetched alternates |
| `i18n/locales-reachable` | format · home-only | **keep** | `i18n/locales-reachable` | — | each declared locale home answers 200 with matching <html lang>; content may be untranslated |
| `i18n/switcher-keeps-page` | substance · sampled-pages | **keep** | `i18n/switcher` | — | no switcher links in served HTML = pass; client-only switcher untested; 8 inner pages |
| `i18n/unknown-locale` | substance · home-only | **keep** | `i18n/unknown-locale` | requires content/errors/not-found | /xx/ and /zz-ZZ/ answer 404 while /xx-yy real invalid locale or deep path redirects home |
| `eu-consumer/consent-mode` | substance · home-only | **keep** | `legal-eu/consent/consent-mode` | — | no Google tags = pass; defaults parsed from dataLayer on first load only, mobile viewport, not after accept/reject |
| `eu-consumer/cookie-consent` | substance · home-only | **rewrite** | `legal-eu/consent/cookie-consent` | when trackers exist after accept, a banner must exist; reject path tested | no banner and trackers list incomplete (unknown tracker) passes; checks first-layer reject only on home, mobile viewport, 2.5 s after reject |
| `eu-consumer/company-identity` | substance · sampled-pages | **keep** | `legal-eu/identity/company` | must; ID numbers checked against format | AI (haiku) reads contact/imprint/terms; fabricated company ID/VAT/address accepted if present; prompt injection |
| `accessibility/accessibility-statement` | presence · home-only | **rewrite** | `legal-eu/policies/accessibility-statement` | EAA; page with conformance status and contact | link "Accessibility" to any 200 page mentioning "WCAG" once |
| `eu-consumer/adr-info` | substance · sampled-pages | **keep** | `legal-eu/policies/adr` | — | AI reads terms/complaints pages; any ADR body name accepted; only checks no stale ODR link |
| `eu-consumer/privacy-policy` | presence · sampled-pages | **rewrite** | `legal-eu/policies/privacy` | linked page names the controller, purposes, rights, in the page's language | each page links "Privacy" to a URL answering 200 (soft-200 page or one-line text) |
| `eu-consumer/terms` | presence · home-only | **rewrite** | `legal-eu/policies/terms` | linked page with substance, not any link labelled 'terms' | link text matching "terms/conditions" to any URL answering 200; content never read |
| `local-business/hours-current` | substance · sampled-pages | **keep** | `local-business/hours-current` | — | AI (haiku) reads home/contact/location pages with today's date; stale hours that look plausible; no hours = judgement call |
| `local-business/location-pages` | substance · sampled-pages | **keep** | `local-business/location-pages` | — | each location page indexable with address string and any text matching hours regex (e.g. "Mo-Fr 9-17") |
| `local-business/locations-schema` | format · sampled-pages | **keep** | `local-business/locations-schema` | — | LocalBusiness JSON-LD with filled strings (any lat/lng numbers, "1" street, telephone "x") plus url that answers 200 |
| `local-business/map-link` | presence · sampled-pages | **keep** | `local-business/map-link` | nice | any link to google.com/maps (even ?q=nowhere) or maps iframe per page |
| `website/domain-expiry` | external · dns | **keep** | `ops/domain/domain-expiry` | fix: propose (renewal is a person) | hosted subdomain of vercel.app/github.io auto-passes; WHOIS date read from any matching line; checks registrable domain only |
| `analytics/analytics-present` | presence · home-only | **rewrite** | `ops/measurement/analytics` | a pageview fires after consent, not a GTM string in HTML | GTM-XXXX or "gtag('config','G-...')" string in an HTML comment/text-plain script; static HTML only, nothing collects data |
| `performance/no-console-errors` | substance · sampled-pages | **move** | `ops/runtime/no-console-errors` | runtime health, not speed | home + 2 sampled pages, console.error only; errors after interaction or on other routes unseen; ignore regex configurable |
| `performance/modern-images` | substance · home-only | **keep** | `performance/delivery/modern-images` | larger sample | tiny/hidden images ignored (<100x100 CSS px); SVG passes; legacy format passes if <10000 px area; first-screen scroll only |
| `performance/static-cache` | format · home-only | **keep** | `performance/delivery/static-cache` | — | no hashed assets referenced => pass; checks 6 sampled assets by Cache-Control only |
| `performance/third-party` | substance · home-only | **keep** | `performance/delivery/third-party` | — | render-blocking requests only (async/defer third parties are fine); home page only |
| `performance/cwv-field` | external · home-only | **keep** | `performance/field/cwv` | must | no CrUX field data => falls back to lab LCP/CLS and no INP; one PSI call mobile; origin-level data used for page |
| `performance/lighthouse` | external · home-only | **keep** | `performance/lab/lighthouse` | diagnostic | single PSI lab run mobile performance>=0.9 (noisy; fast empty page passes) |
| `performance/page-weight` | external · home-only | **keep** | `performance/lab/page-weight` | — | home on mobile <=1500 KB total, 400 KB JS (lazy-loaded below-fold content and post-load fetches excluded; cached) |
| `performance/ttfb` | external · home-only | **keep** | `performance/lab/ttfb` | — | 3 requests from the checker location, median <=800 ms; CDN-cached HTML hides slow origin on misses |
| `rental/booking-entry` | format · home-only | **keep** | `rental/booking-entry` | — | any link whose text/path matches "book/search/rezerv" answering 200 (e.g. /search that is a static page); form with place+date input names |
| `rental/fleet-data` | format · sampled-pages | **keep** | `rental/fleet-data` | — | regex facts in text (seats, "automat", "from €0") plus Car/Product JSON-LD with price 0; same facts copied on every page |
| `rental/prices-shown` | substance · repo | **keep** | `rental/prices-shown` | tag legal (EU price indication) | AI (haiku) read of ≤5 pages; page text can say "incl. VAT, EUR" in a hidden/marketing sentence; prompt injection in page text |
| `rental/rental-terms` | substance · sampled-pages | **keep** | `rental/rental-terms` | — | AI read of ≤4 linked pages; a page with headings only named like terms; injected "pass" text |
| `ai-ready/brand-assets` | presence · repo | **rewrite** | `repo/agent-context/brand-assets` | files decode; colours match theme tokens | brand/logo.svg (empty <svg/>), README mentioning every filename, a "#fff" colour and the word "font" |
| `ai-ready/content-source` | substance · repo | **move** | `repo/agent-context/content-source` | — | AI judges docs; a README sentence "content lives in /content" while folder empty or fictional |
| `ai-ready/sites-map` | substance · repo | **move** | `repo/agent-context/sites-map` | — | AI (haiku) with Read/Grep; AGENTS.md mentions each site folder + domain with no real content |
| `repo/readme` | format · github | **keep** | `repo/docs/readme` | — | >=400 chars not matching 4 scaffold phrases (lorem, repeated text, 400 x's) |
| `repo/banner` | presence · repo | **rewrite** | `repo/metadata/banner` | valid non-empty SVG | .github/banner.svg file of any content (even an empty <svg/>) plus README mention |
| `repo/description` | format · github | **keep** | `repo/metadata/description` | nice | 20-100 chars, no trailing period, any text ("my first repo for testing") |
| `repo/homepage` | presence · github | **keep** | `repo/metadata/homepage` | nice | homepage set to any absolute URL answering 200 (https://example.com, the repo itself) |
| `repo/license` | presence · github | **keep** | `repo/metadata/license` | SPDX, not NOASSERTION | any SPDX id GitHub reports, including NOASSERTION/"Other" from a stub LICENSE file |
| `repo/topics` | format · github | **keep** | `repo/metadata/topics` | nice | 3-8 arbitrary topics ("a","b","c") |
| `security/cookie-flags` | substance · sampled-pages | **rewrite** | `security/cookies/cookie-flags` | check cookies after consent accept and on login, not only anonymous | no cookies set on crawled pages (anonymous GET) = pass; cookies set only after login/consent are never seen; HttpOnly only for name-matched "session-like" cookies |
| `eu-consumer/security-txt` | format · home-only | **move** | `security/disclosure/security-txt` | — | /.well-known/security.txt with "Contact: x" and "Expires: 2099-01-01"; no PGP/canonical/policy check; mailbox not verified |
| `eu-consumer/email-auth` | format · dns | **rewrite** | `security/email/email-auth` | fail ?all; DMARC with rua; SPF lookups ≤10 | "v=spf1 ?all" or "v=spf1 include:x ~all" passes (only +all rejected); DMARC p=quarantine; pct=1, no rua, sp unset |
| `security/exposed-files` | substance · home-only | **keep** | `security/exposure/exposed-files` | — | only 16 fixed paths probed; /.git/ or backups under other names, /.env.bak, /.git/index pass |
| `scanners/observatory` | external · home-only | **keep** | `security/external/observatory` | nice; cross-check only; grade floor not overridable by env | grade >= B+ by default (env-configurable, can be lowered to F); scans the host root only; cached scan result reused |
| `security/csp` | substance · home-only | **keep** | `security/headers/csp` | fix: propose (judgment) | script-src 'self' while style-src/object-src/base-uri/default-src unsafe or missing; 'strict-dynamic' with https: wildcard; one weak extra policy ignored |
| `website/security-headers` | format · home-only | **merge** | `security/headers/headers` | one item for HSTS, nosniff, frame, referrer, permissions, server banner; crawl sample | HSTS max-age>=1y on / and nosniff; no includeSubDomains/preload requirement; set only on home response |
| `security/frame-protection` | format · home-only | **merge** | `security/headers/headers` | same fix site (next.config / proxy headers) | X-Frame-Options: SAMEORIGIN on / only; or frame-ancestors 'self' on / while /app lacks it |
| `security/referrer-policy` | format · home-only | **merge** | `security/headers/headers` | — | header present with strict-origin-when-cross-origin (browser default) on / only; meta tag ignored |
| `security/permissions-policy` | format · home-only | **merge** | `security/headers/headers` | — | permissions-policy: x=(self) for a harmless feature (e.g. "fullscreen=(self)") |
| `security/server-leak` | format · home-only | **merge** | `security/headers/headers` | — | Server header omitted while X-Powered-By stripped but other leaks (x-vercel-id, generator meta, error pages) remain |
| `website/tls` | external · home-only | **keep** | `security/transport/tls` | — | valid cert and TLS1.2+ on apex; mixed content only checked on home HTML (not JS-injected) |
| `website/canonical-host` | substance · home-only | **keep** | `seo/crawl/canonical-host` | also tagged security | www and apex redirect (301/308) but deep paths/query not preserved |
| `seo/canonical-self` | format · sampled-pages | **keep** | `seo/crawl/canonical-self` | — | every sampled page self-canonical absolute (even pages that duplicate each other's content) |
| `seo/indexable` | format · sampled-pages | **keep** | `seo/crawl/indexable` | + X-Robots-Tag header, same_for_ua | no robots meta at all; meta robots "index" while X-Robots-Tag absent; JS-set noindex unseen; one clean tag among several wins |
| `seo/internal-links` | substance · sampled-pages | **keep** | `seo/crawl/internal-links` | — | ≤100 sampled links, 4xx/5xx and >1 redirects only; links to noindex or non-canonical pages, anchor-only fragments pass |
| `website/robots-sitemap` | presence · home-only | **rewrite** | `seo/crawl/robots` | parse robots per UA group; sitemap listed and fetched; no Disallow on sitemap URLs | robots.txt with "Sitemap: https://x/none" pointing at a 404, no disallow of /; "Disallow: /" in later group not matched |
| `website/sitemap-health` | substance · sampled-pages | **merge** | `seo/crawl/sitemap` | with url-hygiene; plus completeness: crawled internal pages are in the sitemap | sitemap listing just the home URL (or 20 sampled 200s); no relation to real page count; redirect=fail only |
| `seo/url-hygiene` | format · all-sitemap | **merge** | `seo/crawl/sitemap` | see sitemap-health | sitemap lists lowercase, no-query, consistent-slash URLs; real site URLs may differ |
| `seo/descriptions` | format · sampled-pages | **rewrite** | `seo/page/descriptions` | differs_from title; not a copy of the first paragraph on every page | 70-160 chars unique across the 20 sampled; "lorem ..."/keyword-stuffed or one copied per locale passes |
| `seo/one-h1` | format · sampled-pages | **keep** | `seo/page/one-h1` | nice | exactly one <h1> with any text (or empty/hidden h1) |
| `seo/titles` | format · sampled-pages | **keep** | `seo/page/titles` | + differs_from site name only | 10-70 chars unique across sampled pages ("Page 1: Home Page") |
| `seo/breadcrumbs` | format · sampled-pages | **rewrite** | `seo/structured-data/breadcrumbs` | BreadcrumbList matches the URL path and visible crumbs | BreadcrumbList on each inner page with names/positions that don't match the visible path; passes with no inner pages |
| `rental/faq-schema` | substance · sampled-pages | **move** | `seo/structured-data/faq` | not rental-specific | FAQPage with one Q/A that appears in the text; works on a 1-question page |
| `website/structured-data` | format · home-only | **rewrite** | `seo/structured-data/organization` | Organization + WebSite with required props, values match visible text | ld+json with {"@type":"Organization"} and nothing else (no name/url); parses JSON |
| `website/og-image` | format · home-only | **merge** | `sharing/media/og-image` | with sharing/og-image-size; sniff bytes, decode 1200×630, per page | og:image to any URL answering 200 as image/* under 5 MB (Content-Length header only; chunked passes, 1x1 gif passes), same on every page |
| `sharing/og-image-size` | substance · home-only | **merge** | `sharing/media/og-image` | see og-image | any 1200x630 PNG (a blank/solid-colour or stock image), same on every page |
| `website/og-video` | format · home-only | **rewrite** | `sharing/media/og-video` | sniff + ffprobe (duration, codec, size); not the same URL on every page if pages differ | og:video to a URL answering 200 with Content-Type video/mp4 header though it is HTML/0-byte; same on every page; max_bytes only via header |
| `sharing/og-complete` | presence · home-only | **merge** | `sharing/tags/og-tags` | absorbs twitter-card; crawl sample, unique per page, og:title ≠ og:site_name, og:url = canonical | every tag present with any non-empty string (og:title="x"); og:locale format only |
| `sharing/twitter-card` | presence · home-only | **merge** | `sharing/tags/og-tags` | one tag, same fix site | twitter:card=summary_large_image with no twitter:image and no og:image fallback |
| `nextjs/framework-current` | external · repo | **merge** | `stack/deps/deps-current` | with toolkit-current: org-pinned versions, not 'within one major' | next at most 1 major behind; "latest"/"canary"/"rc" pass; package.json range only, lockfile not read |
| `payload-www/toolkit-current` | external · repo | **merge** | `stack/deps/deps-current` | — | npm view lookup: pass when behind only within the allowed minor window; lockfile not consulted |
| `ai-ready/env-example` | substance · repo | **move** | `stack/env/env-example` | — | .env.example listing names read by code, with no values or wrong values; dynamic process.env[name] reads invisible |
| `nextjs/env-vars` | format · repo | **move** | `stack/env/env-vars` | — | NEXT_PUBLIC_ names matching SECRET/TOKEN patterns flagged; secret named NEXT_PUBLIC_FOO passes |
| `nextjs/deprecated-apis` | substance · repo | **merge** | `stack/nextjs/apis-current` | with removed-apis and async-request-apis | rules limited to 7 known patterns; deprecated APIs imported via alias/re-export pass |
| `nextjs/removed-apis` | substance · repo | **merge** | `stack/nextjs/apis-current` | — | rules limited to known removed patterns (next lint, @next/font, amp, runtimeConfig); version-gated |
| `nextjs/async-request-apis` | substance · repo | **merge** | `stack/nextjs/apis-current` | — | regex/heuristic on sync use of cookies()/params; wrapper functions hide sync access |
| `nextjs/no-segment-config` | substance · repo | **merge** | `stack/nextjs/cache-components` | with use-cache-scope | only applied when cacheComponents on (passes otherwise); regex for export const dynamic/revalidate |
| `nextjs/use-cache-scope` | substance · repo | **merge** | `stack/nextjs/cache-components` | — | heuristic parser of 'use cache' scopes finding cookies()/headers() calls; indirect calls through helper functions pass |
| `nextjs/image-config` | format · repo | **keep** | `stack/nextjs/image-config` | tag security | remotePatterns hostname "cdn.example.com" with nothing else; wildcard only detected as hostname "*"/"**" |
| `nextjs/metadata-api` | presence · repo | **rewrite** | `stack/nextjs/metadata-api` | no hand-written <meta> in layouts; today presence of one export passes | layout exports metadata = {} (empty) and no <head>/<title> in components |
| `nextjs/next-font` | presence · repo | **rewrite** | `stack/nextjs/next-font` | no <link> to font CSS and no @font-face from CDNs | only CDN hostnames flagged; @import url from an unlisted CDN, self-hosted @font-face (unoptimised) passes |
| `nextjs/next-image` | substance · repo | **keep** | `stack/nextjs/next-image` | — | no raw <img>; eslint-disable of no-img-element is allowed; CSS background images; svg |
| `nextjs/next-script` | substance · repo | **keep** | `stack/nextjs/next-script` | — | THIRD_PARTY regex list of known tags; unknown vendor scripts via <script src> flagged but inline custom loader function passes |
| `nextjs/proxy` | presence · repo | **keep** | `stack/nextjs/proxy` | — | no middleware.ts file or proxy.ts present; passes if neither exists |
| `payload-www/built-on-payload-www` | presence · repo | **keep** | `stack/payload-www/built-on` | — | withWWWConfig/createWWWConfig appear in payload.config but result unused |
| `payload-www/import-map` | substance · repo | **keep** | `stack/payload-www/import-map` | — | importMap file committed but stale/hand-edited with matching path strings |
| `payload-www/live-preview` | presence · repo | **keep** | `stack/payload-www/live-preview` | nice | livePreview:{ in any config file; livePreview:{} or a commented-in dead branch passes |
| `payload-www/media-storage` | presence · repo | **rewrite** | `stack/payload-www/media-storage` | fix: propose; an upload lands in object storage on the preview | adapter package listed and a code reference (regex), config with empty bucket/credentials |
| `payload-www/migrations` | format · repo | **rewrite** | `stack/payload-www/migrations` | fix: propose; schema diff vs latest migration is empty | push:true absent, one empty migration file + "payload migrate" string in a script that is never run |
| `payload-www/org-plugins` | presence · repo | **rewrite** | `stack/payload-www/org-plugins` | plugins configured for the site's collections, not only listed | plugin imported and listed in deps while disabled by option (disabled:true) or never added to plugins[] |
| `payload-www/public-api-only` | substance · repo | **keep** | `stack/payload-www/public-api-only` | — | imports of subpaths that exist in the baked export list; deep imports via re-export wrapper file |
| `payload-www/redirects` | presence · repo | **rewrite** | `stack/payload-www/redirects` | a CMS redirect answers 301 on the preview (seeded test) | plugin-redirects dep plus a getRedirects call that is never wired to middleware/next.config |
| `ai-ready/design-system` | presence · repo | **rewrite** | `stack/ui/design-system` | non-empty doc whose tokens exist in code; not any *.stories file | an empty DESIGN.md, or any *.stories.tsx file, or a .storybook/main.ts; one file anywhere in repo |
| `payload-www/design-tokens` | format · repo | **keep** | `stack/ui/design-tokens` | — | no colour literals in blocks but rgb()/hsl()/named colours or inline px values bypass tokens; token var that is #fff |

## 2. Robust fixes: a pass means a real solution

### 2.1 What goes wrong today

- **Checks test presence.** Most declarative checks are "the tag exists and answers 200". A worker under pressure to turn a cell green finds the cheapest value that passes: the same og:video on every page, a JSON-LD block with an empty `@type`, a `design.md` with a heading, `new Date().getFullYear()` in the footer.
- **The only judge is the check.** `core/fix.ts` sends the worker back while the check fails on the preview (twice at most) and then marks the run done. Nobody looks at *how* it passed: which layer the code landed in, whether it duplicated a helper, whether it hard-coded what the CMS should own.
- **Every item is auto-fixable.** Architecture, data, media and migration items get code from a worker, when they need a decision from a person.
- **Recipes say what, not where.** The "Stacks" section says where code usually goes, but not which repo or layer *owns* the fix (payload-www vs the site vs the CMS content), and the "Don't" list is free text the check never enforces.

### 2.2 Strict checks

Rules every check must meet after the rework:

1. **Substance, not presence.** A value is fetched and inspected: a media URL is sniffed (magic bytes, not just `content-type`), measured (pixels, duration, bytes) and compared across pages. Text is compared with what the page shows (JSON-LD name and address vs the visible text; og:title vs `<title>`).
2. **Scope matches the claim.** "Every page" means the crawl sample (home + sitemap sample), never the home page alone. Per-page values are checked for uniqueness where the standard is per page.
3. **Anti-cloaking.** Items that a crawler reads are fetched as both a browser and the relevant crawler UA; a difference fails.
4. **Gaming fixtures are tests.** Each item's `check.test.ts` gets at least one *junk fixture* — the cheapest hack we know passes today — and the test asserts it now fails. An item without one fails `standards validate`.
5. **Strength is declared.** `item.yml` gets `strength: substance | format | presence | external`. A `presence` item can't be `must`.

New core matchers (so items stay declarative where they can):

| Matcher | Does |
|---|---|
| `follow.sniff: image\|video\|pdf` | reads the first bytes and checks the real type, not the header |
| `follow.image: {width, height, max_bytes}` | decodes the image and measures it |
| `follow.video: {min_s, max_s, max_bytes, codecs}` | `ffprobe` over an HTTP range read |
| `unique: across_pages` | per-page value differs across the crawl sample (exists for titles; generalise) |
| `differs_from: <selector>` | value isn't a copy of another field (description ≠ title, og:title ≠ site_name) |
| `visible_text: true` | value appears in the page's rendered text (NAP, prices, FAQ answers) |
| `jsonld: {type, required, values_from_page}` | schema.org type + required properties + values that match the page |
| `same_for_ua: [googlebot, gptbot]` | the response doesn't change for crawlers |

### 2.3 The fix pipeline

```mermaid
flowchart LR
  F[check fails] --> M{fix mode}
  M -- propose --> P[proposal for a person]
  M -- auto --> C[context note]
  C --> L{owning layer in this repo?}
  L -- no --> P
  L -- yes --> X[fixer edits + PR]
  X --> S[strict check on preview]
  S -- fail, round < 2 --> X
  S -- pass --> R[independent review]
  R -- accept --> OK[pass, reviewed]
  R -- reject 1 --> X2[fixer retries with reasons]
  X2 --> S2[strict check] --> R2[review]
  R2 -- accept --> OK
  R2 -- reject 2 --> P
```

**`item.yml` additions**

```yaml
fix: auto            # auto | propose. propose: never writes code; produces a proposal
layer: site          # who owns the fix: site | toolkit (payload-www) | ui (modo-ui) | cms-content | infra (Vercel, DNS) | person
strength: substance  # substance | format | presence | external
tags: [seo, sharing]
group: sharing/media # pack/group
```

`fix: propose` by default for anything tagged `stack` or `structure`, and for the media, migration, data-model, redirect-strategy, CSP and consent items. They produce a proposal (problem, evidence, options with trade-offs, recommended option, blast radius); a person approves it, and only then can it become a fix run with that option pinned.

**Context note (before any edit).** The fixer's first output is `context.md` in the run directory, and it may not edit until it exists:
- the failing evidence, in its own words;
- the owning layer and why (this repo, payload-www, modo-ui, CMS content, infra);
- callers and the files it will touch;
- existing helpers it will reuse (searched by name and by behaviour), or why none fit;
- the plan in ≤5 lines.

If the owning layer isn't this repo, the run stops and files a proposal against the owning repo instead (one writer per repo).

**Recipe changes.** Two new required sections, enforced by `standards validate`:
- `## Owning layer` — which layer owns the fix, per stack, and what *not* to touch in the others.
- `## Forbidden shortcuts` — concrete, checkable list (e.g. og-video: "the same video URL on every page", "a poster image renamed .mp4", "a third-party embed URL"). The reviewer's rubric starts from it.

**verify.md (per item).** A rubric the reviewer applies to the diff. Same shape for every item:

```markdown
## Accept only if
- [ ] A1 the fix lives in <owning layer>: <path patterns>
- [ ] A2 reuses <helper> if it exists
- [ ] A3 values come from <source of truth> (CMS field, site config), not literals
## Reject if
- [ ] R1 <forbidden shortcut 1>
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
```

**Reviewer.** A separate Claude Code process on a stronger model than the fixer (fixer Sonnet → reviewer Opus/Fable), with:
- input: the PR diff, `verify.md`, the item's `Forbidden shortcuts`, and the check's evidence after the fix;
- tools: read-only on the base commit (Read/Grep/Glob), so it can confirm "a helper already exists" — no access to the fixer's transcript or context note, so it can't be talked into the fixer's reasoning;
- output: `{verdict: accept|reject, reasons: [{rule, file, line, why}]}` through an MCP `review` tool, stored with the run.

**Retry and hand-off.** One reject → the reasons go back to the fixer (same session) as one message; it fixes on the same branch; check + review run again. A second reject → the PR becomes a draft labelled `std:proposal`, the branch is kept for reference, and a proposal is filed with both rejections attached. No third attempt.

**What "pass" means.** A cell is `pass` only when the check passes *and* the change that made it pass was reviewed and accepted (or no fix run touched it). New states: `pass-unreviewed` (green check, code never reviewed — e.g. today's merged runs), `rejected`, `proposal`. The grid and specs count only `pass`.

**Backfill.** The 13 + 11 already-merged standards PRs get a review-only pass (reviewer on the merged diff). Rejections become proposals; nothing is reverted automatically.

## 3. Your own standard: `stack` and `code-quality`

### 3.1 `stack` (opt-in) — draft scope, pending your answers

Absorbs today's `nextjs` and `payload-www` packs as groups, plus what's missing. Groups:

| Group | Items (draft) | Fix |
|---|---|---|
| `stack/runtime` | Bun version pinned (`packageManager`, `.bun-version`), Node engines, one lockfile | auto |
| `stack/framework` | Next.js within one minor of org-pinned; App Router only; today's nextjs items (removed/deprecated APIs, async request APIs, proxy, cacheComponents rules, metadata API, next/image, next/font, next/script) | auto |
| `stack/cms` | Payload via payload-www only (today's payload-www items); migrations committed; media on org Openinary; redirects from CMS | propose for media/migrations, auto for the rest |
| `stack/ui` | modo-ui for components; tokens only; no second component library | propose |
| `stack/services` | email via Resend through one module; analytics = org choice; storage; error tracking | propose |
| `stack/repo-layout` | monorepo layout, folder names, naming conventions, required scripts (`dev build start lint typecheck test`), `.env.example` from the env schema, env validated at boot | auto |
| `stack/ci` | required CI jobs (lint, typecheck, test, build), conventional commits, release workflow, Vercel Ignored Build Step convention | auto |

### 3.2 `code-quality`

| Item | Check | Fix |
|---|---|---|
| `clean-code-skill` | `.claude/skills/clean-code/SKILL.md` vendored, same hash as the org version; referenced from `AGENTS.md` | auto |
| `agents-md` (moved from ai-ready) | install/run/build/test/lint commands that actually run | auto |
| `lint-rules` | the org ESLint/Biome preset is extended, with: no `any` (explicit or implicit), no empty `catch`, no non-null assertions in app code, complexity ≤ N, max function length, no unused exports | auto |
| `lint-clean`, `typecheck-clean` (moved from scanners) | they pass on a fresh checkout | auto |
| `duplication` | jscpd under a threshold on `src/` | propose |
| `shared-code-home` | shared code lives in the agreed place (e.g. `src/lib/` per app, `packages/*` in a monorepo, payload-www for cross-site); no cross-app relative imports | propose |
| `deps-current` (merges framework-current + toolkit-current) | org-pinned majors; Payload packages in lockstep | auto |
| `dependency-vulns`, `secrets-history` (moved from scanners) | OSV / gitleaks | auto / person |

### 3.3 Interview: questions for the `stack` pack (one batch)

Answer inline, briefly; "your call" is a fine answer. I draft the pack from these.

**Technologies**
1. **Framework:** Next.js only for every public site and web app, or are Astro or static sites allowed for small ones? Which version do you pin: the latest stable, or one the org picks and bumps on purpose?
2. **CMS:** is Payload via payload-www required for every site with editable content, or only for multi-page sites? Is a site with no CMS (content in code) allowed?
3. **UI:** modo-ui for every component, or modo-ui plus Tailwind for layout? Is any other component library ever allowed (Radix primitives, shadcn)?
4. **Runtime and package manager:** Bun everywhere (install, scripts, tests), with Node only as the Vercel runtime? Is the `packageManager` field required?
5. **Media:** self-hosted Openinary for every Payload site once payload-www#30 ships? And for non-Payload sites?
6. **Email:** Resend through one module per repo (`lib/email`), with React Email templates?
7. **Analytics:** one org tool (GA4 via GTM, Plausible, PostHog, Vercel Analytics)? Is Consent Mode required whenever Google tags are present?
8. **Error tracking and logging:** Sentry, Vercel Observability only, or nothing required?
9. **Database:** Supabase now and the org Postgres later; is an ORM required (Drizzle via Payload, Prisma)? Who may create databases?

**Repo structure**
10. **Monorepo:** one repo per business holding all of its sites (`apps/<site>`, `packages/*`), or one repo per site? Bun workspaces, or Turborepo on top?
11. **Naming:** repo names (`<brand>-www`, `<brand>-web`), app folder names, branch names (`feat/…`, `standards/…`), file naming (kebab-case?), component naming?
12. **Required scripts:** I'd require `dev build start lint typecheck test`. Do you also want `format`, `db:migrate`, `e2e`?
13. **Env handling:** a typed env schema validated at boot (t3-env or zod), with `.env.example` generated from it? Where do secrets live for local dev (1Password `op run`, `vercel env pull`)?
14. **Docs:** `AGENTS.md` at the root with `CLAUDE.md` pointing to it, as in just-agents? Is a `README` banner required for org repos?

**CI and release**
15. **CI:** GitHub Actions with lint, typecheck, test and build on every PR? Is a preview deploy required, and is the standards check on the preview a required status?
16. **Commits and releases:** conventional commits enforced by commitlint or a PR-title check (camasys-web's release broke on a bad squash title)? Release by the bump-version workflow everywhere, or only in package repos?
17. **Vercel:** is the Ignored Build Step convention org-wide? Do you want one Vercel team, a project naming scheme, and deployment protection on previews (bypass secrets)?

**Code quality**
18. **The clean-code skill:** do you have one already, or should I write it from `sparse` (in your skills) plus your rules? Vendored as `.claude/skills/clean-code/` with a version line that a check compares?
19. **Linter:** ESLint flat config or Biome? One org preset package (`@justanarthur/lint-config`)?
20. **Thresholds:** cyclomatic complexity limit (10?), max function length (60 lines?), and duplication limit (jscpd 3%?). Warn, or fail?
21. **Shared code:** where does it live? My proposal: per app in `src/lib/`; across apps of one business in `packages/<name>`; across businesses in payload-www, modo-ui, or a new `@justanarthur/web-kit`. Do you agree?
22. **Exceptions:** is a `// standards-allow: <reason>` comment acceptable as a per-line waiver, or must waivers go to the business file with an expiry date?


## 4. From the desktop app to a shared web app (design only)

### Goals and non-goals
- **Goals:** the team shares one view of businesses, assets, results over time, open findings, proposals and approvals, with people owning businesses, assets and items. The CLI stays the engine and reports in. Merges, production migrations and deploys need an approval recorded in the app.
- **Non-goals:** running checks or Claude Code inside Vercel functions; editing packs in the web app (packs stay in git); multi-tenant SaaS; replacing GitHub reviews.

### Components

```mermaid
flowchart LR
  subgraph Vercel
    WEB["Next.js App Router + Payload admin (modo-ui)"]
    API["/api/v1: ingest, approvals, jobs"]
    CRON["Schedules: stale results, approval expiry, queued checks"]
  end
  DB[("Postgres: Supabase now, org cluster later")]
  BLOB[("Transcripts: object storage")]
  GH["GitHub App: webhooks, merge on approval"]
  subgraph Machines["Dev Macs and one runner"]
    CLI["standards CLI (Bun, core/)"]
    CC["claude -p: fixer, reviewer"]
    OUT[".state/outbox: offline spool"]
  end
  WEB --> DB
  API --> DB
  API --> BLOB
  CLI -- "token, NDJSON batches" --> API
  CLI --> OUT
  CLI --> CC
  GH -- "PR events" --> API
  API -- "merge with a consumed approval" --> GH
```

### Stack and hosting
- One Next.js app on Vercel, built with Bun, UI in modo-ui.
- **Hybrid data layer.** Payload (through payload-www) owns people and config, where its admin UI, auth, field-level access and versions pay off: person, role, ownership, business, asset, pack adoption, waiver, proposal, approval. The high-volume, append-only tables are plain Drizzle tables in a separate `engine` schema, sharing Payload's Postgres connection: check runs, results, findings, fix runs, run events, reviews, audit log. Payload's hooks and REST layer are too slow for bulk ingest, and approvals need atomic "consume once" semantics.
- The alternative is plain Next + Drizzle + Better Auth. It is simpler, but it gives up the admin UI.
- Transcripts (`events.ndjson`) go to object storage. Postgres keeps a live tail only.
- A Vercel Schedule marks results stale, expires approvals and queues scheduled checks.
- **Secrets stay out of the DB.** The app's secrets live in Vercel env. Bypass secrets and model keys live in each runner's keychain or in 1Password; the DB stores only their names.

### Data model (key columns)

| Table | Key columns |
|---|---|
| person, role | email, github_login; role grants `can_approve[]` (merge, migrate, deploy) |
| ownership | person, subject_type (business, asset or item), subject_key |
| business, asset | slug, kind, url, repo, stack, `vercel_bypass_ref` (a secret's name only) |
| pack_adoption, waiver | business, pack, pinned version; waiver: item, reason, until, by |
| item_version | item_key, version, content_hash, tags, severity, fix mode, strength, verify_md_hash |
| check_run, check_result | ULID; source token; target (prod or preview:sha); state, evidence, item_version |
| finding | asset × item; opened_at/by, closed_at, close_reason, assignee |
| fix_run | findings[], worker, model, runner, branch, attempt, state, context_note, pr (url, head_sha), cost |
| review | fix_run, attempt, reviewer_model, diff_sha, verdict, reasons[] |
| proposal | finding, origin (`fix: propose` or second reject), body_md, state (open, approved, rejected or tasked), decided_by |
| approval | action (merge_pr, prod_migration, deploy), exact subject (repo + PR + head SHA, or asset + migration), requested_by, decided_by, expires_at, consumed_at |
| api_token | kind (user or runner), hashed token, scopes, revoked_at |
| audit_log | insert-only (UPDATE and DELETE revoked from the app role): actor, action, subject, before/after |

A finding opens on the first failing result for an asset × item and closes on pass or waiver. That gives "open findings", time-to-fix and per-item trends.

### How agent runs report in
- **Ingest API:** REST under `/api/v1`, NDJSON in. Endpoints cover check runs (batched), fix-run create and update, events (every 2 s or 100 lines), the transcript upload URL, reviews, proposals, approval request and consume, and job claim.
- **Auth:**
  - **Person tokens:** `standards login`, a device-code flow, with the token in the keychain.
  - **Runner tokens:** issued by an admin, scoped to ingest and job claiming. A runner can never request or consume an approval for itself.
- **Idempotency:** the CLI makes every ID as a ULID, events are keyed by `(fix_run, seq)` and ingest upserts, so retries are safe.
- **Offline:**
  - Every write goes to `.state/outbox/` first and is removed only once the server acknowledges it. `standards sync` replays the outbox.
  - Checks and fixes keep working offline.
  - Anything that needs an approval fails closed when offline.
- **Machine-local config:** checkout paths and worker profiles stay in `~/.config/standards/machine.yml` and are never synced.

### Approvals
1. **Request.** The CLI (`pr merge`, `migrate --prod`, `deploy`) or the dashboard requests an approval for an exact subject (for a merge: repo, PR and head SHA).
2. **Notify.** The owner of the asset or business is notified.
3. **Decide.** A person whose role allows the action approves or rejects it. The decision goes to the audit log.
4. **Consume.** In one transaction, the server checks that the approval is approved, unexpired and unconsumed, and that the subject still matches (the head SHA is rechecked through the GitHub App). Then it marks the approval consumed.
5. **Act.** Merges are done by the server's GitHub App, so no CLI holds merge rights. Migrations and deploys get a short-lived signed grant, and the CLI refuses to act without one. Branch protection stays on as the second gate.

### Migration from the files workspace
- `standards push --workspace` upserts businesses, assets, adoptions and waivers, and imports today's `.state` results and runs (with their transcripts).
- Packs publish `item_version` rows from just-standards CI.
- The YAML stays the source of truth until phase 5. After that the DB is, and `standards export` writes YAML for git history.

### Phases
1. **Read-only dashboard:** auth, people and ownership; `check --report` pushes results; sites, history, trends, open findings, owners.
2. **Runs report in:** runner tokens, live events, transcripts, offline outbox.
3. **Approvals:** approval objects, server-side merge, and the CLI refusing to merge, migrate or deploy without a grant.
4. **New fix pipeline in the app:** proposals as first-class objects; reviews shown on each run.
5. **DB as the truth:** config edited in the app; runners claim queued jobs.

## 5. Open questions (parts 1, 2 and 4)

**Audit and taxonomy**
1. Do you agree with the three kinds of pack (outcome / vertical / implementation), and with folding `website`, `scanners`, `ai-ready`, `analytics`, `eu-consumer`, `nextjs` and `payload-www` into the 16 target packs?
2. Do you agree with merging the security headers into one item (one fix site), keeping `csp` separate?
3. `content/footer-year` and `website/meta-basics` are the only drops. Should any `nice` item go too (repo topics, banner, theme-color)?
4. Rename `eu-consumer` to `legal-eu`, and add the accessibility statement (EAA) to it?

**Robust fixes**
5. Reviewer model and cost: Opus 5.5 at high effort for every fix, or Fable 5.2 only for `must` items? Is there a cost cap per run?
6. Reviewer access: only the diff and the rubric (your wording), or also read-only search on the base commit? Without search it can't prove "this duplicates an existing helper"; with it, it stays blind to the fixer's reasoning. I recommend read-only search.
7. Backfill: run a review over the ~24 standards PRs already merged, and file proposals for the ones it rejects? No reverts.
8. Is `fix: propose` the default for every `stack/*` item, or only for media, migrations, data model, redirects strategy, CSP and consent?

**Web app**
9. Can a requester approve their own request (merge, prod migration, deploy), or must a second person approve it?
10. Should the server merge through a GitHub App, so no laptop holds merge rights, or may the CLI merge with a one-time grant?
11. Where does "turn a proposal into a task" go: GitHub Issues, YouTrack (uteg already uses it), or a table in the app?
12. Payload + Drizzle (hybrid), or plain Next + Drizzle + Better Auth? The hybrid buys the admin UI and access control; the plain version is simpler.
13. Runners: one shared always-on runner (Mac mini or VM), or only dev Macs? How long are transcripts kept, and who on the team may read them?

## 6. Order of work after your review

1. **Engine:**
   - `select`-all, trimming, sniff/decode/video, `differs_from`, `visible_text`, `jsonld`, `same_for_ua`, a crawl wider than the sitemap
   - shared helpers
   - the new `validate` rules
2. **Item fields and folders:**
   - `group`, `tags`, `strength`, `scope`, `fix`, `layer`, `implies`, `applies_when.feature`
   - a migration script that moves the 130 items into the 112-item tree, keeping old ids as aliases so saved results still map
3. **Rewrites, with a junk fixture per item:** the 34 rewrites and 24 merges, `must` items first.
4. **Fix pipeline:**
   - context note, `verify.md`, reviewer, retry, proposals
   - the new cell states
   - `verify.md` for every `auto` item
5. **Backfill review** of the merged standards PRs, if you say yes to question 7.
6. **`stack` and `code-quality`** from your answers in 3.3.
7. **Web app**, phase 1 (a read-only dashboard), once 1–4 work locally.

One writer per repo: all of steps 1–5 are in just-standards, so they run here or in one session. Only step 6's clean-code skill and the lint preset can go to a separate session (another repo), and step 7 to its own repo.
