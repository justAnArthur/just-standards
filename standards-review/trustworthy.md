# Trustworthy: review of the checks (2026-12-12)

Scope: the packs of the Trustworthy area, "Is it honest, current and complete, and does it look the part?": `content`,
`brand` and `ops` (which dissolves, section 4). Branch `claude/review-trustworthy-97c5c1`, cut from `feat/standard-model`.

Every finding is evidence of what the check read ("answered 200", "names the author only in its markup"), never
"compliant", "certified" or "guaranteed".

After this review:

| Pack | Items (severity) |
|---|---|
| `content` | not-found (must), charset (must), promo-freshness (must), not-found-page (should, **new**), bylines (should, **new**), broken-images (should), no-placeholder (should), contact-reachable (should, was must), facts (should), hero (should), html-valid (should) |
| `brand` | icons (should), manifest (should) |
| `ops` | analytics (should, was must), domain-expiry (should), no-console-errors (should): all leave `ops`, section 4 |

## 1. The references read

| Reference | Read | What it gave |
|---|---|---|
| Google Search Central, [Creating helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) | 2026-12-12, whole page | "Content and quality questions" (spelling, "sloppy or hastily produced", headings that summarise), "Who, How, and Why" ("Do pages carry a byline, where one might be expected?"), "changing the date of pages to make them seem fresh", "trust is most important" |
| [Search Quality Rater Guidelines](https://static.googleusercontent.com/media/guidelines.raterhub.com/en//searchqualityevaluatorguidelines.pdf), edition of 10 December 2026 | 2026-12-12, the PDF downloaded and read as text | 2.5.2 (who is responsible and who created the content), 2.5.3 (About us, contact and customer service information: "extremely important for websites that handle money"), 3.4 (E-E-A-T, Trust), 4.5 (untrustworthy pages: inadequate information, deception), 4.6.1 (no or little main content), 4.6.2 (hacked, defaced, spammed), 5.2.2 (filler), 5.5 (unsatisfying information about the website), 9.4 (pages with outdated content: "Site owners must provide enough context so visitors do not confuse past information for current facts") |
| NN/g, [10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | 2026-12-12 | 1 (visibility of status builds trust), 9 (recognise, diagnose, recover from errors), 10 (help) |
| NN/g, [Trustworthiness in Web Design: 4 Credibility Factors](https://www.nngroup.com/articles/trustworthy-design/) | 2026-12-12 | design quality (typos and broken links degrade credibility), up-front disclosure (contact, costs, shipping, returns), comprehensive, correct and current content, connected to the rest of the web |
| NN/g, [Error-Message Guidelines](https://www.nngroup.com/articles/error-message-guidelines/), [Top 10 Guidelines for Homepage Usability](https://www.nngroup.com/articles/top-ten-guidelines-for-homepage-usability/), ['About Us' Information](https://www.nngroup.com/articles/about-us-information-on-websites/), ['Contact Us' Page Guidelines](https://www.nngroup.com/articles/contact-us-pages/) | 2026-12-12 | the 404 page "violates" plain-language error messages; "Explain Who You Are and What You Do"; contact: phone and e-mail, not only a form, linked in the footer. (NN/g's 404-page article at `/improving-dreadful-404-error-pages/` answers 404 itself.) |
| web.dev, [Add a web app manifest](https://web.dev/articles/add-manifest), [Maskable icons](https://web.dev/articles/maskable-icon), [Install criteria](https://web.dev/articles/install-criteria) | 2026-12-12 | `short_name` or `name`, `start_url` required, 192 and 512 px icons, theme_color "should match" the page's theme-color; install needs `display` standalone-like |
| Google, [Favicon in Search](https://developers.google.com/search/docs/appearance/favicon-in-search); MDN [theme_color](https://developer.mozilla.org/en-US/docs/Web/Manifest/theme_color); Apple, [Configuring Web Applications](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html) | 2026-12-12 | favicon: a `<link rel="icon">` on the home page, square, at least 8×8 (48×48+ recommended), crawlable, stable URL; MDN's own examples use named colours (`"red"`, `"white"`); Safari searches the root for `apple-touch-icon…` when no link names one |
| [Webbkoll](https://webbkoll.5july.net/en/about) | 2026-12-12, about and FAQ | method only (one page, nothing clicked, no consent); its check list is in its code, not on the pages |
| [Blacklight](https://themarkup.org/blacklight) and its [methodology](https://themarkup.org/blacklight/2020/09/22/how-we-built-a-real-time-privacy-inspector) | 2026-12-12 | nine tests: third-party cookies, ad trackers, key logging, session recording, canvas fingerprinting, Facebook pixel, Google Analytics remarketing audiences, X pixel, TikTok pixel |
| Google Analytics [answer 9304153](https://support.google.com/analytics/answer/9304153); Tag Platform [consent mode](https://developers.google.com/tag-platform/security/guides/consent) | 2026-12-12 | the GA page is "Set up Analytics", verification is one line (Realtime); consent mode defaults are not set by default, `wait_for_update` |

## 2. Coverage matrix

Legend: **covered** (by the item named), **partial** (part of it; the rest named), **missing** (a check could read it;
proposed in section 6), **elsewhere** (another area's item), **rejected** (not a check, with the reason).

### Google: helpful content and the rater guidelines

| Reference | What it asks | Status | Item / reason |
|---|---|---|---|
| SQRG 2.5.2 | it is clear who is responsible for the website | partial | `content/facts` (name, address, a way to reach the business, in visible text); the legal identity is Lawful's (`lawful-eu/company`, `lawful-de/impressum`); an About page with real text is proposal T3 |
| SQRG 2.5.2; helpful content "Who" | who created the content: a byline where one is expected | covered | `content/bylines` (**new**) |
| SQRG 2.5.3; NN/g Contact Us | contact and customer service information, easy to find from the home page | covered | `content/contact-reachable` (every page's footer, a dialable `tel:`, a contact page that offers a way in) |
| SQRG 2.5.3 | for shops: payment, exchange and return policies | elsewhere | Lawful (`lawful-eu/terms`) |
| SQRG 3.3 | reputation research: reviews and what others say | rejected | outside the site; needs a search API and a person's reading, and a check can't tell a fair review from an unfair one |
| SQRG 3.4; helpful content | E-E-A-T, trust most important | partial | the items in this area are its measurable parts; expertise and experience are a person's judgment |
| SQRG 4.5.1, 5.5 | inadequate or unsatisfying information about the website | partial | `content/facts`, `content/contact-reachable`; proposal T3 |
| SQRG 4.5.3 | deceptive purpose, information or design (ads disguised as content) | rejected | needs a person; a model's guess would be a must's false positive waiting to happen |
| SQRG 4.5.4, 5.3 | ads or SC that obstruct or distract from the main content | elsewhere | Usable or Converts (intrusive interstitials, as Found noted) |
| SQRG 4.6.1 | no main content, little main content | covered | `content/no-placeholder` ("an empty page: no visible text as served") |
| SQRG 4.6.2 | hacked, defaced or spammed pages | elsewhere / missing | Safe: injected spam links (pharma, casino, the Japanese keyword hack) are a security finding; proposed to the Safe session |
| SQRG 5.2.2; helpful content | filler, low-effort content | partial | `content/no-placeholder` catches template filler (lorem ipsum, "your text here"); low-effort writing is a person's judgment |
| Helpful content | spelling or stylistic issues, sloppy or hastily produced | partial | `content/no-placeholder` (leftovers, rendered `undefined`/`NaN`); spelling is proposal T5 |
| Helpful content | the main heading is a descriptive, helpful summary, not exaggerated | partial | `content/hero` (home page only); every page's title is Found's (`seo/title`) |
| Helpful content | changing dates to seem fresh | rejected | a check can't see whether the content changed with the date; a recorded history (the watch) could, later |
| SQRG 9.4 | old content gives enough context not to be read as current | covered | `content/promo-freshness` (offers, seasons, events and announcements on the home and offer pages) |
| SQRG 9.4 | business contact pages need to stay current | partial | `local-business/hours-current` (Found) for hours; a moved address is a person's |
| SQRG 4.6.3–4.6.6 | expired domain, site reputation and scaled content abuse | rejected | spam policies about the content's origin; not readable from one site's pages |

### NN/g: trust, errors, help

| Reference | What it asks | Status | Item / reason |
|---|---|---|---|
| Credibility: design quality | looks legitimate and finished | partial | `content/broken-images`, `content/no-placeholder`, `brand/icons`, `brand/manifest`, `ops/no-console-errors`; visual polish beyond that is a person's |
| Credibility: typos and broken links | | partial | broken internal links are Found's (`seo/internal-links`); broken outbound links: proposal T4; typos: proposal T5 |
| Credibility: up-front disclosure | contact, prices, fees, shipping, returns | partial | contact: `content/contact-reachable`; prices and terms: Lawful (`lawful-eu/terms`) and Converts (prices reachable) |
| Credibility: comprehensive, correct, current | | partial | current: `content/promo-freshness`; correct facts: `content/facts`; comprehensive is a person's |
| Credibility: connected to the web | reviews and third-party presence | rejected | outside the site (as SQRG 3.3) |
| Heuristic 9, error messages | errors in plain words, with a way on | covered | `content/not-found-page` (**new**): an HTML page, words saying the page isn't there, a visible link home |
| Heuristic 9 | form errors | elsewhere | Usable (form error identification, WCAG 3.3.1) |
| Heuristic 10, help | help is easy to find | partial | `content/contact-reachable` |
| Homepage guideline 1 | a tagline: who you are and what you do | covered | `content/hero` |
| Homepage guideline 3 | corporate information in one place ("About") | missing | proposal T3 |
| Error pages | a missing page answers as missing | covered | `content/not-found` (status; Google and RFC 9110) |

### web.dev and the icons

| Reference | What it asks | Status | Item / reason |
|---|---|---|---|
| Google favicon | `<link rel="icon">` on the home page, an image | covered | `brand/icons` (each favicon an image by its bytes) |
| Google favicon | square, at least 8×8, 48×48+ recommended | partial | the bytes are read, the shape isn't: proposal T6 (a tightening of `icons`) |
| Google favicon | crawlable, not blocked by robots.txt | missing | proposal T6 |
| Apple | a touch icon, 180×180 | covered | `brand/icons`; but Safari also finds `/apple-touch-icon.png` at the root without a link, which the check doesn't read: a possible false positive on a should (open question 4) |
| web.dev manifest | `name` or `short_name`, `start_url`, 192 and 512 px icons, colours | covered | `brand/manifest` (v3 accepts `short_name` and named colours) |
| web.dev manifest | theme_color matches the page's theme-color | covered | `brand/manifest` |
| web.dev maskable icon | a maskable icon with a safe zone | rejected | a polish for installed apps; reading the safe zone needs image analysis, and most sites are not installed apps |
| Install criteria | `display` standalone, HTTPS, no `prefer_related_applications` | rejected for this area | installability is a web app's feature, not trust; a site is a site in a browser. A `webapp` vertical could hold it |

### Webbkoll and Blacklight (for `ops/analytics`)

| Reference | What it does | Status | Item / reason |
|---|---|---|---|
| Blacklight: ad trackers, third-party cookies, Facebook / X / TikTok pixels, GA remarketing | before consent | elsewhere | Lawful: `lawful-eu/cookie-consent` (trackers and cookies before any choice) |
| Blacklight: session recording, key logging, canvas fingerprinting | | elsewhere | Lawful proposal 9 (engine request E2) |
| Webbkoll: HTTPS, HSTS, CSP, referrer policy | | elsewhere | Safe (`security`) |
| Webbkoll / Blacklight: which third parties a page loads | an inventory | partial | `ops/analytics` knows 13 analytics tools by their collect requests; a full third-party inventory is a report, not a pass/fail: rejected as a check |
| (measurement itself) | the site measures its visitors | covered | `ops/analytics` (a pageview after consent); now a should, moving to Converts |

## 3. Changes

| Item | Change | Kind | Why |
|---|---|---|---|
| `content/not-found` | v3 → v4: only the status. 2xx is a soft 404, 5xx a server error, 3xx not ending in a 4xx a fail; any 4xx but 429 meets it, with a note when it isn't 404; a firewall's challenge (`cf-mitigated`, `x-vercel-mitigated`, 429) is an error | loosened, fixed-false-positive | Google's status-code page: every 4xx but 429 means "doesn't exist" to its crawlers; RFC 9110 15.5.5. The old must also asked for a link home and four words, which no source asks: example.com (a correct 404 without links) failed the must. A challenged random URL failed it too ("answered 403, expected 404") |
| `content/not-found-page` | **new**, should, practice (NN/g heuristic 9, error-message guidelines): the page an unknown URL shows is HTML, says so in words and has a visible link home; `na` when no unknown URL answered a 4xx (that is `not-found`'s) | added | the part of the old must that rests on usability, not on a source |
| `content/bylines` | **new**, should: pages with Article-family JSON-LD (top level, `@graph` or a WebPage's `mainEntity`; not a blog index's listed posts, not `og:type`, which Yoast puts on every page) name their author in visible text, the one the markup declares, or show a byline | added | helpful content "Who", SQRG 2.5.2, Google's Article docs |
| `content/promo-freshness` | v3 → v4: the code rule (before the judge) fails only campaigns tied to a day of the year with a past year (Black Friday, Cyber Monday, Christmas/Vianoce/Weihnachten, Easter/Veľká noc/Ostern, Valentine, Halloween, Silvester, Mikuláš); a generic "Sale 2025", "Výpredaj 2025", "Akcia 2025" goes to the judge. Basis: UCPD Art. 6 plus SQRG 9.4; the Slovak act dropped (the UCPD covers the EU, and this isn't a Lawful item). `manual:` whether an undated offer still runs | fixed-false-positive, editorial | "Výpredaj 2025" in December 2026 is as often a clearance of 2025 models, which is current, as a stale offer: car dealers and rentals say it every winter |
| `content/contact-reachable` | v3 → v4: must → should. Basis: SQRG 2.5.3 and RFC 3966; the e-Commerce Directive and the Slovak act dropped | severity, editorial | its legal duty (an e-mail address) is `lawful-eu/company`'s (Lawful decision 2); without law, "every page's footer" and "phone numbers as `tel:` links" are good practice with a measurable effect: a should |
| `content/facts` | `cost: model` (it asks the judge through `askAbout`; it said `free`); SQRG 2.5.2 and 2.5.3 added; tag `legal` dropped | editorial | the judge refuses an item without `cost: model` (O9); it rests on Google docs, not law (Lawful decision 4) |
| `content/broken-images` | basis: the HTML Standard, 4.8.3, an `img`'s `src` must reference an image resource | editorial | B1: a real source. Stays should (section 5) |
| `content/no-placeholder` | basis: Google's helpful content questions ("sloppy or hastily produced") | editorial | B1: a real source. Stays should (section 5) |
| `content/hero` | stays a practice, with references: NN/g homepage guideline 1, Google's "does the main heading provide a descriptive, helpful summary" | editorial | Google's question covers the heading, not "for whom" or the call to action, so a source basis would claim more than it says |
| `brand/manifest` | v2 → v3: `short_name` without `name` meets it; a CSS named colour is a colour; the page's theme-color is compared with the manifest's only when both are codes or both names | loosened, fixed-false-positive | web.dev: "at least one of `short_name` or `name`"; MDN's examples use `"white"`, `"red"`; `white` vs `#ffffff` can't be compared without a colour table |
| `ops/analytics` | v2 → v3: must → should, basis a practice with the GA and consent-mode pages as references (the first retitled: the page is "Set up Analytics", not "Verify your data collection") | severity, editorial | the docs say how to verify a tag, not that a site must measure; a site without analytics (a privacy choice) isn't broken for visitors, illegal or insecure |
| fixtures | met fixtures through a stand-in judge for `hero`, `facts`, `promo-freshness` (`packs/content/judge.ts`, Found's copy, until the SDK has one) | — | every item of `content`, `brand`, `ops` now has met and junk fixtures |

Pack versions: `content` 8 → 9, `brand` 3 → 4, `ops` 4 → 5, each with a typed changelog entry. New sources locked with
`standards sources --add` per pack.

Checked and kept as they are: `content/charset` (must: the HTML Standard requires UTF-8; precision below),
`content/html-valid` (should, external), `brand/icons` (should), `ops/domain-expiry` (should), `ops/no-console-errors`
(should).

## 4. Where `ops` and the moving `content` items go (moves happen in the serial step)

| Item | Verdict | Why |
|---|---|---|
| `ops/domain-expiry` | **Safe** (as proposed) | an expired domain can be bought by someone else and serve the site's visitors and its e-mail: a security exposure for owner and visitors |
| `ops/analytics` | **Converts**, together with `legal-eu/consent-mode` (Lawful decision 1), one group: the tag setup is one fix site | measurement answers "can the owner see whether visitors do what the site is for", not whether a visitor can trust the site. If Converts stays out of the free scan, these two go with it; nothing in Trustworthy needs them |
| `ops/no-console-errors` | **Trustworthy**, into `content` (group `runtime`, alias `ops/no-console-errors`) | a feature that broke silently is what "looks the part" and "complete" are about (NN/g: design quality); the model already put it here |
| `content/contact-reachable` | **stays in Trustworthy** | SQRG 2.5.3 and NN/g treat contact information as a trust signal; the Converts question ("reach the contact form" as a journey) is a different, future item, not this one |
| `content/promo-freshness` | **stays in Trustworthy** | "current" is the area's own word; SQRG 9.4; Lawful declined it (decision 3) |
| `content/facts` | **stays in Trustworthy** | who runs the site and how to reach them (SQRG 2.5.2, 2.5.3); Found agreed (`seo/organization` asks only name and url) |

After the moves `ops` is empty and is removed with a `removed` changelog entry.

## 5. Precision

The bar for a must: zero false positives (the item fails a site that meets it) on at least 5 confirmed met and 5
confirmed not-met labels. A must that doesn't reach it ships as should in v1, with a `severity` changelog entry, back to
must when it has the labels. Every label below was re-checked live by an independent verifier on 2026-12-12 (curl with a
browser and a plain user agent, unknown paths at 1 to 4 segments; headless Chromium for avis.sk's 404, the Guardian's
galleries and dennikn.sk's minúta posts). Its verdict is the label; none is upgraded to reach a count. "The item says" is
the item as changed in section 9, run on the same day.

### `content/not-found` v5 (must)

| Site | Proposed | Verifier | The item says | |
|---|---|---|---|---|
| bbc.co.uk, apple.com, europcar.sk, dennikn.sk, figma.com, ikea.com, stripe.com, theguardian.com | met | confirmed met | pass | 8 met |
| avis.sk | met | **disagrees: not met** (exactly 3 segments answer 200) | fail: `/__standards/404-check/<id>` answered 200 (v4 passed it: a false negative, fixed in v5) | not met |
| sme.sk, alza.sk | met | needs a person (a Cloudflare challenge on every URL, home included) | error (the firewall answered) | not counted |
| dm.de, linear.app, 163.com, qq.com, notion.so | not met | confirmed not met | fail | 5 not met |
| rakuten.co.jp | met (flagged) | **not met** (a browser gets a 200 soft 404; the checker gets 404) | pass | a false negative, kept and recorded |

Confirmed: 8 met, 6 not met (5 + avis.sk). False positives: 0. **Bar reached: stays must.** False negatives: rakuten.co.jp
(below).

### `content/charset` v3 (must)

| Site | Proposed | Verifier | The item says |
|---|---|---|---|
| bbc.co.uk, apple.com, avis.sk, europcar.sk, dennikn.sk, heise.de, stripe.com | met | confirmed met | pass |
| idnes.cz, lidovky.cz (windows-1250), lib.ru (koi8-r), abehiroshi.la.coocan.jp, itmedia.co.jp, 2chan.net (Shift_JIS) | not met | confirmed not met | fail |

Confirmed: 7 met, 6 not met. False positives: 0. **Bar reached: stays must.**

### `content/promo-freshness` (was a must)

No labels: 50 SK, CZ and DE shops' home pages showed no past-year day-of-year campaign on 2026-12-12, and the judge's
verdicts need a person to label. 0 confirmed met, 0 confirmed not met. **Bar not reached: should in v1** (v5, `severity`,
"back to must when it has the labels"). January, after the Christmas campaigns end, is when stale ones are easy to find.

No other item in `content` or `brand` is a must.

### The shoulds, on real sites (no bar; the labels for when one is proposed as a must)

| Item | Site | Verifier | The item says now |
|---|---|---|---|
| `not-found-page` v2 | bbc.co.uk, apple.com | confirmed met | pass |
| | example.com | confirmed not met | fail |
| | avis.sk | needs a person, narrowed: empty body as served, rendered "404 Stránka neexistuje … Späť na úvodnú stránku" with two home links | error: drawn by JavaScript, can't be read as served (decision 3) |
| | dm.de | confirmed na | na |
| | dennikn.sk, europcar.sk (not labelled) | — | pass (v1 failed them: section 9, the words outside links) |
| | figma.com (not labelled) | — | error: drawn by JavaScript |
| `bylines` v2 | zive.cz | confirmed met (4 NewsArticles) | pass on 2 current articles; a third (premium, `Marek Lutonský` only in its scripts as served) fails: needs a person |
| | heise.de | confirmed not met | fail (Bestenlisten info pages: no author, or Daniel Schraeder only in JSON-LD) |
| | theguardian.com | **disagrees: met** (the galleries show the author) | pass for galleries with a named author (Jim Powell, Matt Fidler); v1 failed them: a false positive, fixed (section 9). Galleries whose JSON-LD says "Guardian staff reporter" and whose byline credits a photographer ("Photographs by Fabrice Coffrini/AFP") fail: needs a person |
| | dennikn.sk | confirmed not met (minúta posts 5908078, 5908075) | fail |
| | avis.sk | needs a person (agree) | fail: company news with no author |

**Known false negative:** rakuten.co.jp answers the checker's user agent (`just-standards/0.1`) 404 and a browser a 200 soft
404 with a 51-byte Akamai body. The item can't measure what a browser gets without asking as one, and asking every site as a
browser is a choice for every http check, so it belongs in `get` (engine need 7). Until then it is recorded here; the check reports what the site answered the checker.

## 6. Proposals (missing checks, in the order I'd add them)

- **T1 `content/no-console-errors`**: the move of `ops/no-console-errors` (section 4).
- **T3 `content/about`** (should): the site links an About page (or section) with real text that says who runs it (SQRG 2.5.2, NN/g homepage guideline 3). Overlaps Lawful's imprint in the EU; wanted for sites outside it.
- **T4 `content/outbound-links`** (should): links to other sites answer (NN/g: broken links degrade credibility). Internal links are Found's; outbound ones are nobody's yet. Needs politeness to third parties (HEAD, one per host).
- **T5 `content/spelling`** (nice, `cost: model`): spelling and grammar in the page's language (helpful content). Precision risk: brand names, dialects; manual review of every finding first.
- **T6 `brand/icons` tightened**: the favicon is square and at least 8×8 decoded, not blocked by robots.txt (Google's favicon page). (The root touch icon half is done: section 9.)
- **For Safe:** injected spam (hidden links to pharma or casino sites, the Japanese keyword hack), SQRG 4.6.2 and Google's hacked-content policy.

## 7. Engine and SDK needs (out of scope here; written for the engine session)

1. **Done (#72):** a stand-in judge in the SDK (`just-standards/sdk/testing/judge`, `fakeJudge`): `content` is the fourth pack to copy `judge.ts` (after `ai-visibility`, `local-business`, `i18n`). Same as Found's ask 2.
2. **`validate`'s AI scan misses `askAbout`**: `content/facts` declared `cost: free` while asking the judge through it (fixed here). Same as Found's ask 1.
3. **A `manual:` list is read as a `manual` result path** (`model.ts` `fixtureProblems`): `not-found-page`, `bylines`, `promo-freshness` warn "fixtures missing: its manual paths" though their scripts never return `manual`. Same as Lawful's E3.
4. **Done (#72):** the page's own JSON-LD nodes in the SDK: `jsonLdNodes` flattens every nested node and marks them with a `NESTED` symbol the SDK doesn't export, so a check can't tell a page's Article from a listed post. `bylines` parses the blocks itself (`ownNodes`); an SDK `ownNodes` or an exported `isNested` would serve `seo/structured-data` too.
5. **`content/html-valid` on the anonymous scan** posts six pages per scan to the public W3C Nu service (`STANDARDS_NU_URL`, one page a second). At 500 scans a day that is 3,000 posts a day to a free public service: the scan box needs a local `vnu` (`STANDARDS_VNU_JAR`), or the item should be `runs_on: site` until it has one.
6. **Browser checks and a firewall's 403** (Lawful's E9) hold for `ops/analytics` and `ops/no-console-errors` too: a challenged visit must be `error`.
7. **The checker's user agent:** sites can answer `just-standards/0.1 (+…)` differently from a browser (rakuten.co.jp: 404 to the checker, a 200 soft 404 to a browser). For `content/not-found`, asking the unknown URLs with a browser user agent too, and reporting the browser's answer, would close the false negative; it's a choice for every http check, so it belongs in `get`.

## 8. Decisions (2026-12-12)

The owner's rule: take the answer the cited source supports; where it is silent, the one that never passes what the check
couldn't measure.

1. **`broken-images` and `no-placeholder` stay should.** Both cite a source now (HTML Standard 4.8.3, Google's helpful
   content questions), which would support a must, but neither has a confirmed label: broken images and template leftovers
   are rare on live sites and the precision run found none. By the bar (section 5) they ship as should, back to must with 5
   confirmed met and 5 confirmed not-met labels and no false positive.
2. **`promo-freshness` ships as should** (v5, `severity`). Its basis (UCPD Art. 6, SQRG 9.4) supports a must, but it has
   no confirmed label of either kind, and its other path is a model's judgment. Back to must when it has the labels.
3. **avis.sk's 404 page: what a visitor sees, and the check reports error when it can't read that.** The item's source is
   NN/g (heuristic 9, error-message guidelines): it is about what a user sees and can do. A visitor to avis.sk sees "404
   Stránka neexistuje" and two links home, so by the source the page meets the item, and failing it was a false
   positive. The check reads the page as served, without a browser, so it can't confirm what JavaScript draws either:
   an empty body with scripts is now `error` ("can't be read without a browser"), never pass and never fail
   (`not-found-page` v2). The recipe no longer forbids a JavaScript-drawn page as a shortcut; it asks for a server-rendered
   one because only that can be checked.
4. **`contact-reachable` and `analytics` stay should.** Their sources (SQRG 2.5.3, RFC 3966; the GA and consent-mode
   docs) describe good practice and how to verify a tag, not a duty; the duty (an e-mail address) is
   `lawful-eu/company`'s. `analytics` is in `measurement` now (#80).
5. **`brand/icons` counts the root touch icon** (v3, `fixed-false-positive`). Apple's Safari guide, the item's own source,
   read live: "If no icons are specified using a link element, the website root directory is searched for icons with the
   apple-touch-icon... prefix." So a 180×180 `/apple-touch-icon.png` with no link meets it. The item became a script
   (an http check can't say "this link, or else this file"); favicons and the touch icon are still judged by their bytes,
   and a firewall's challenge is an error. On real sites: avis.sk and stripe.com pass; bbc.co.uk (a 57×57 root icon),
   github.com (120×120), apple.com (152×152, and no `<link rel="icon">`) and example.com fail.
6. **Changed sources: not accepted.** `standards sources --update` accepts every changed source of a pack at once, and
   accepting one nobody re-read would pass what wasn't checked. Re-read on 2026-12-12: the HTML Standard's charset section
   ("The Encoding standard requires use of the UTF-8 character encoding") and MDN's meta charset ("its value must be an
   ASCII case-insensitive match for the string \"utf-8\"") still say what `content/charset` rests on. Still to re-read by a
   person: the HTML Standard's and MDN's theme-color, MDN's manifest page (`brand/manifest`), and the three Nu validator
   pages (`content/html-valid`); then `standards sources --update --pack content --pack brand`. The UCPD on EUR-Lex reads
   as `same` now.
7. **The rater guidelines stay `official-docs`.** The schema's types are `law`, `regulator`, `spec` and `official-docs`,
   "the docs of the vendor or project the item is about"; the guidelines are Google's own published document on what its
   Search treats as trustworthy, the closest of the four. They are cited beside Google Search Central pages, never alone
   for a must.

## 9. Changes after the decisions

| Item | Change | Kind | Test (fails before, passes after) |
|---|---|---|---|
| `content/not-found` v5 | unknown URLs at every depth from 1 to 4 segments (`/x`, `/a/x`, `/a/b/x`, `/a/b/c/x`), not only 1 and 4: a catch-all route at one depth answers 200 where the depths around it answer 404 (avis.sk at 3) | tightened | `fails a soft 404 at one depth only` |
| `content/not-found-page` v2 | a body empty as served and drawn by scripts is `error` (decision 3); the words a page says are counted outside its links, not as all words minus every link's words (dennikn.sk links each article twice, by its photo's alt text and its title, and failed with 381 words of text) | fixed-false-positive | `a 404 drawn only by JavaScript…`, `reads the words outside the links…` |
| `content/bylines` v2 | an article's `<address>` is a byline (HTML Standard 4.3.10: the contact information for its article's author); a byline in markup counts however far from the headline. The Guardian's galleries failed because the engine's visible text glued "Matt Fidler" to the `<details>` dateline after it ("Matt FidlerThu"), not because of the 60-word window; fixed in `visibleText` (below) | fixed-false-positive | `a byline in the article's markup passes however far from the headline` |
| engine `visibleText` | every block element (HTML's flow content that isn't phrasing: `details`, `summary`, `figure`, `figcaption`, `main`, `aside`, lists, tables…) separates words at its start and its end tag; it listed 20 elements and only their start tags. Its end-tag handler goes through `unseenDepth`'s `onEnd`, since an element keeps only its last end-tag handler | fixed (`fix(engine)`) | `streamed.test.ts`: `block elements end a word`, `text after a hidden block still reads` |
| `content/promo-freshness` v5 | must → should (decision 2) | severity | — |
| `brand/icons` v3 | the root touch icon counts (decision 5); a script | fixed-false-positive | `without a link, a touch icon at the root… passes` |

Pack versions: `content` 10 → 11, `brand` 4 → 5, each with a typed changelog entry. The engine change is the only one
outside the packs: it is in its own commit, so it can be reviewed, or moved to the engine's branch, on its own. Engine
and pack tests: before 1364 pass, after 1371 pass (0 fail, 1 skip both times).
