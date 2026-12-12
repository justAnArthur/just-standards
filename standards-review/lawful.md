# Lawful: review of the checks (2026-12-12)

Scope: the packs of the Lawful area, EU first, then Germany and Slovakia. Before this review they were one pack, `legal-eu`
(7 items). After it:

| Pack | Jurisdiction | Items |
|---|---|---|
| `lawful-eu` | `eu` | cookie-consent, consent-withdrawal (new), company, privacy, terms, withdrawal-function (new), accessibility-statement: all should in v2 (§4.3) |
| `lawful-de` | `de` | impressum (new), dispute-resolution (new): both should in v2 (§4.3) |
| `lawful-sk` | `sk` | adr (should, moved from `legal-eu`) |
| `legal-eu` | `eu` | consent-mode only, waiting to leave Lawful (decision 1) |

Every finding is evidence of what the check read ("names the controller", "links no terms"), never "compliant". Every
item has a `manual:` list of what the check never reads, so a met result never claims more than it checked.

## 1. Coverage matrix

Legend: **covered** (by the item named), **partial** (the item reads part of the duty; the rest is in its `manual:`
list or below), **missing** (a duty a check could read and none does yet: proposed), **rejected** (not a check for
Lawful, with the reason).

### GDPR and ePrivacy (with EDPB, CNIL, DSK guidance)

| Reference | Duty | Status | Item / reason |
|---|---|---|---|
| ePrivacy Art. 5(3), EDPB 05/2020, CNIL | nothing stored or read on the device before consent | covered | `lawful-eu/cookie-consent` (the `trackers` expectation before any choice) |
| EDPB Cookie Banner Taskforce, CNIL | reject on the first layer, as one click | covered | `lawful-eu/cookie-consent` |
| EDPB Taskforce | rejecting holds (no tracking after reject, on the next page too) | covered | `lawful-eu/cookie-consent` |
| EDPB Taskforce, CNIL | reject as prominent as accept (size, colour, contrast) | partial | `cookie-consent` manual list; deceptive colours need a visual judge (proposal 5) |
| Planet49 (CJEU C-673/17), EDPB 05/2020 | no pre-ticked categories | partial | `cookie-consent` manual list; reading the second layer is proposal 5 |
| EDPB 2/2023 (technical scope of Art. 5(3)) | pixels, URL tracking and cookieless pings before consent need consent too | covered | `cookie-consent` v3: the engine's `trackerOf` counts Consent Mode's `gcs=G100` ping before a choice as tracking (decision 7.2); requests no known tracker's endpoint or file name gives away stay in its manual list |
| GDPR Art. 7(3), EDPB 05/2020 § 113-116, CNIL | withdrawing as easy as giving: a way back to the choice | covered | `lawful-eu/consent-withdrawal` (new) |
| GDPR Art. 12, WP29 transparency (WP260 § 11: a link on every page) | the notice easy to reach from every page | covered | `lawful-eu/privacy` (crawl) |
| GDPR Art. 13(1)(a) | controller's identity and contact | covered | `lawful-eu/privacy` (names the controller) |
| GDPR Art. 13(1)(c) | purposes | covered | `lawful-eu/privacy` (purpose lexicon, 16 languages) |
| GDPR Art. 13(2)(b), (d) | the data subject's rights and the right to complain | partial | `privacy` reads three rights; all of them in its manual list |
| GDPR Art. 13(1)(b)-(f), 13(2)(a) | DPO, legal basis, recipients, transfers, retention | partial | `privacy` manual list; an AI read of the policy is proposal 6 |
| GDPR Art. 13 at collection | forms that collect data say why, near the form | missing | proposal 7 |
| GDPR Art. 44 ff., DSK Orientierungshilfe Telemedien | third-party embeds that send the IP before consent (Google Fonts, YouTube, Maps) | missing | proposal 8; the LG München I Google Fonts ruling is a court, which `basis` can't cite yet (engine request E4) |
| TDDDG § 25 (DE) | Germany's Art. 5(3) | covered | `lawful-eu/cookie-consent` (same duty; no national item needed) |
| Webbkoll | third-party requests, cookies, HTTPS, CSP, referrer policy | partial | the legal part (third parties and cookies before consent) is `cookie-consent`; headers and HTTPS are Safe's (`security`) |
| Blacklight | trackers, session recording, keystroke logging, canvas fingerprinting, Facebook/Google remarketing | partial | trackers and remarketing before consent: `cookie-consent`; session recording and fingerprinting without consent: proposal 9 (engine request E2) |

### Consumer law: identity, prices, terms, withdrawal, disputes

| Reference | Duty | Status | Item / reason |
|---|---|---|---|
| e-Commerce Dir. Art. 5(1)(a)-(d), (g) | name, address, e-mail, register and number, VAT number | covered | `lawful-eu/company` (e-mail now required, v4) |
| e-Commerce Dir. Art. 5(1)(e), (f) | supervisory authority, regulated profession | partial | `company` manual list |
| e-Commerce Dir. Art. 10(3) | terms available to store and reproduce | covered | `lawful-eu/terms` (HTML page, not a PDF only) |
| CRD Art. 6(1)(b), (c) | trader's identity, address, phone, e-mail before a distance contract | covered | `lawful-eu/company` |
| CRD Art. 6(1)(e), (g), (h), (l) | total price, payment and delivery, withdrawal, legal guarantee | partial | `lawful-eu/terms` reads price, withdrawal or cancellation, complaints; the rest in its manual list |
| CRD Art. 6(1)(h), Annex I(B) | the model withdrawal form | partial | `terms` manual list; proposal 10 |
| CRD Art. 11a (Dir. 2023/2673), BGB § 356a, SK 108/2024 § 20a | the "withdraw from contract here" function, since 19 June 2026 | covered | `lawful-eu/withdrawal-function` (new, should until it reaches the precision bar) |
| CRD Art. 8(2) | the "order with obligation to pay" button | missing | needs a journey to the last checkout step (January, row 10): proposal 11 |
| Price Indication Dir. Art. 6a (Omnibus), SK 108/2024 § 7, PAngV § 11 | an announced reduction states the lowest price of the last 30 days | missing | proposal 12 |
| Price Indication Dir. Art. 3 | unit price beside the selling price | missing | proposal 13 (product pages with a quantity) |
| UCPD Art. 7(6), Annex I 23b | how reviews are checked to come from real customers | missing | proposal 14 (needs `cost: model`) |
| UCPD Art. 6 | misleading actions: an expired offer shown as current | rejected for Lawful | `content/promo-freshness` (decision 3) |
| ADR Dir. Art. 13(1)-(2) | name the ADR body where the trader is committed or obliged | covered nationally | the EU article binds only traders committed or obliged; the national duties are `lawful-sk/adr` and `lawful-de/dispute-resolution` |
| ODR Reg. 524/2013 Art. 14 | link to the ODR platform | rejected | repealed by Reg. 2024/3228; the platform closed on 20 July 2025. A stale link is named in the evidence, never a breach on its own |
| Geo-blocking Reg. 2018/302 | no blocking or redirecting by nationality or residence | missing | proposal 15 (needs requests from several countries) |

### Accessibility (EAA, EN 301 549, WAD)

| Reference | Duty | Status | Item / reason |
|---|---|---|---|
| EAA Art. 13(2), Annex V; SK 351/2022; BFSG § 14, Annex 3 | an e-commerce service publishes how it meets the accessibility requirements | covered | `lawful-eu/accessibility-statement` (now only on sites that sell) |
| EAA Art. 4(5) | microenterprises exempt for services | partial | `accessibility-statement` manual list (can't be detected) |
| BFSG Annex 3 Nr. 1 | name the market-surveillance authority | partial | `accessibility-statement` manual list |
| EAA Annex I, EN 301 549 clause 9 (= WCAG 2.1 AA) | the site itself is accessible | rejected for Lawful | Usable's (`accessibility`, the axe split): the law asks it, but the measure is the same as Usable's, and two areas must not report one finding twice. Lawful's report should link those results (open question 4) |
| Web Accessibility Directive 2016/2102 Art. 7 | public-sector bodies: a statement with status, feedback and enforcement | missing | proposal 16: a public-sector variant once public bodies are detected |

### Germany

| Reference | Duty | Status | Item / reason |
|---|---|---|---|
| DDG § 5 (formerly TMG § 5) | the Impressum: name, address, e-mail, representative, register, VAT ID, easy to find and always reachable | covered | `lawful-de/impressum` (new; should in lawful-de v2 until it has the labels, §4.3) |
| VSBG § 36 | whether the trader takes part in consumer dispute resolution | covered | `lawful-de/dispute-resolution` (new, should: the ≤ 10 employees exemption can't be detected) |
| VSBG § 37 | after a dispute arose: name the body | rejected | happens in correspondence, not on the site |
| TDDDG § 25 | cookies | covered | `lawful-eu/cookie-consent` |
| BFSG | accessibility statement | covered | `lawful-eu/accessibility-statement` |
| BGB § 356a | withdrawal function | covered | `lawful-eu/withdrawal-function` |
| BGB § 312j(3) | "zahlungspflichtig bestellen" button | missing | proposal 11 (journey) |
| MStV § 18(2) | editorially responsible person for journalistic content | missing | proposal 17 (needs a detector for editorial sites) |

### Slovakia

| Reference | Duty | Status | Item / reason |
|---|---|---|---|
| 22/2004 § 4 | operator's identity on the site | covered | `lawful-eu/company` (the EU Art. 5 it transposes; IČO and IČ DPH formats checked) |
| 22/2004 § 4(1)(e) | the supervisory authority (the SOI inspectorate) | partial | `company` manual list |
| 108/2024 § 5(1)(q), (3) | ADR notice with a link to the body, in the terms and on the site | covered | `lawful-sk/adr` |
| 108/2024 § 5(1) a-p | pre-contract information | partial | `lawful-eu/terms` |
| 108/2024 § 7 | reductions against the lowest price of 30 days | missing | proposal 12 |
| 108/2024 § 20a | withdrawal function "odstúpiť od zmluvy tu" | covered | `lawful-eu/withdrawal-function` |
| 351/2022 § 6 | accessibility statement | covered | `lawful-eu/accessibility-statement` |
| Reklamačný poriadok (Občiansky zákonník § 622 ff., 108/2024) | complaints procedure available to consumers | partial | `terms` reads "complaints or liability"; which act and § asks the separate document is open question 5 |

## 2. What changed, item by item

| Item | Version | Change | Why |
|---|---|---|---|
| `lawful-eu/cookie-consent` (was `legal-eu/cookie-consent`) | 2 | moved, editorial | +EDPB 2/2023 and CNIL sources; manual list names what the check lets through (cookieless pings, prominence, pre-ticked boxes) |
| `lawful-eu/privacy` | 3 → 4 | moved, **fixed-false-positive** | a page whose `<html lang>` contradicts its text (`lang="en"` on a Slovak shop linking "Ochrana súkromia") is read in its text's language (`readLanguage` in `sdk/legal`, comparing only the two candidates); an app shell or bot challenge (`rendersInBrowser`) is `error`, not a fail on every page. The same two fixes hold in terms, company, accessibility-statement, withdrawal-function, impressum, dispute-resolution and adr. Manual list: legal basis, retention, recipients, transfers, DPO, all rights, a true policy |
| `lawful-eu/terms` | 4 → 5 | **fixed-false-positive** | a brochure site that links no terms failed, yet no law asks it for terms: now `na` without a sign of selling. The sales sign reads link text in any case and counts a price-list link ("Pricing", "Preise", "Cenník"). SK source dropped (the EU article is the basis); jurisdictions `[eu]` |
| `lawful-eu/company` | 3 → 4 | **tightened** | Art. 5(1)(c) asks for an e-mail address; a phone alone no longer passes. E-mail read in brackets and behind Cloudflare's protection (`emailsOf` in `just-standards/sdk/legal`), so an obfuscated address isn't a new false positive. SK source dropped (22/2004 § 4 transposes the cited article) |
| `lawful-eu/accessibility-statement` | 3 → 4 | **loosened** | the EAA covers e-commerce services, so a site that sells nothing is `na`; it fails only on what Annex V asks (a statement naming the standard or law); status, feedback and date (the W3C and public-sector model) are named in the evidence, not failed; a statement linked from some pages passes, the others are named |
| `lawful-eu/consent-withdrawal` | 1 | added (should) | GDPR 7(3) |
| `lawful-eu/withdrawal-function` | 1 | added (should) | CRD Art. 11a |
| `lawful-de/impressum` | 1 | added (must) | DDG § 5 |
| `lawful-de/dispute-resolution` | 1 | added (should) | VSBG § 36 |
| `lawful-sk/adr` (made from `legal-eu/adr`, no alias) | 3 → 4 | removed from legal-eu, **fixed-false-positive** | a stale ODR link failed the item even when a proper ADR notice was there; no law forbids the link. Now named in the evidence only. A notice that names the SOI with its web address passes without the AI judge (cheaper, a met fixture). Judge prompt limited to Slovak bodies. Jurisdiction `[sk]`: the EU article binds only traders committed or obliged to ADR, Slovakia obliges every trader |
| `legal-eu/consent-mode` | 2 | unchanged | see decision 1 |

Moves keep every old key in `aliases`, except into a national pack: `legal-eu/adr` and `eu-consumer/adr-info` are not
aliases of `lawful-sk/adr`, since an alias hands the item to every business that adopted the old pack, and that would
apply Slovak law to a site no one placed in Slovakia (`packs/lawful-sk/aliases.test.ts` keeps it so). The pack
changelogs log the moves as `moved` / `editorial` with no version bump where nothing measured changed, and the ADR item
as `removed` from legal-eu. The national packs reach a business that adopts them; the free scan applies them only where
it detects the country.

### 2.1 Second round: the owner's decisions (lawful-eu v2, lawful-de v2)

| Item | Version | Change | Why |
|---|---|---|---|
| `lawful-eu/cookie-consent` | 2 → 3 | **severity** (should), **tightened** | the bar (§4.3). A tracker served from the site's own host is known by its own file and cookie names: Exactag's `exactag.js` and `exactag_*` cookies through manufactum.de's `ext.` subdomain passed before; and Consent Mode's cookieless ping (`gcs=G100`) before any choice counts (decision 7.2). Both in the engine's tracker list (`engine/core/checks/web/trackers.ts`), the layer that owns it, with `trackers.test.ts` |
| `lawful-eu/privacy` | 4 → 5 | **severity** (should) | the bar (§4.3) |
| `lawful-eu/terms` | 5 → 6 | **severity** (should), **loosened**, **tightened** | the bar (§4.3). alnatura.de reached `met`: "Preise & Auszeichnungen" (prizes and awards) was read as a price list, so the site counted as a shop and its terms of use were judged. A price-list word (Preise, pricing, cenník) now counts only as a link's whole text or a path segment; alnatura.de is `na`. Tightened: "Prices" joins the list, so a link of that text alone is a sales sign too |
| `lawful-eu/company` | 4 → 5 | **severity** (should), **loosened** | the bar (§4.3). An operator the page labels as such ("Prevádzkovateľ:", "Inhaber:") with an address and an e-mail address but no legal form and no register ID is couldn't check, not fail (decision 7.3); with no operator named, it still fails (Art. 5(1)(a)) |
| `lawful-eu/withdrawal-function`, `accessibility-statement` | 1 → 2, 4 → 5 | loosened, tightened | the same sales sign as terms |
| `lawful-de/impressum` | 1 → 2 | **severity** (should) | the bar (§4.3) |

## 3. Decisions

1. **`legal-eu/consent-mode` is not Lawful.** It checks Google's EU user consent policy and Ads measurement (Consent
   Mode v2 defaults). The law's part, nothing stored or sent before consent, is `cookie-consent`'s, and a Consent Mode
   pass is no evidence of lawfulness: denied-mode pings still read the device (EDPB 2/2023). It belongs with the site's
   analytics (`ops/analytics` today, Trustworthy or Converts after `ops` dissolves). Until that session takes it, it
   stays alone in `legal-eu`, whose description says so; moving it is one `git mv` and an alias.
2. **`content/contact-reachable` is not Lawful.** Its claim (every page offers a phone, e-mail or contact link, a
   phone as a working `tel:` link) is about reaching the business, Converts'. The legal duty it cites (e-Commerce
   Art. 5(1)(c), an e-mail address) is now `lawful-eu/company`'s. Recommendation to the `content` session: replace its
   law sources with a practice or usability basis, so one legal duty isn't reported twice.
3. **`content/promo-freshness` stays out of Lawful.** An expired offer shown as current can be a misleading action
   (UCPD Art. 6), but the check's measure is freshness, judged by a model, and the law needs the offer to be one a
   consumer acts on. It fits Trustworthy with its law source. Lawful's measurable price duty is proposal 12 (the
   30-day prior price).
4. **`content/facts`** (tagged legal) rests on Google docs, not law: not Lawful.
5. **National items** never use their own subject as a jurisdiction signal (O7): `lawful-de/impressum` must not be
   switched on by the imprint's own address; the engine's detection (row 5) decides.

## 4. Precision

The bar for a `must`: zero false positives on at least 5 met and 5 not-met labels. Run on 2026-12-12, live (no recorded
corpus yet), on 20 real shops: DE alnatura.de, dm.de, hornbach.de, hugendubel.de, jako-o.com, manufactum.de, otto.de,
rossmann.de, sport-schuster.de, tchibo.de, zalando.de; SK andreashop.sk, biodomov.sk, bux.sk, datart.sk, gorila.sk,
hej.sk, martinus.sk, nay.sk, pilulka.sk. Seven others answered the checker with a 403 and were left out (thalia.de,
bergfreunde.de, idealo.de, alza.sk, notino.sk, drmax.sk, mojalekaren.sk). Results are from the final code (script items
re-run after each fix; browser items from the first run).

**The labels are proposed, not confirmed.** I read the checker's evidence and, for every fail and every doubtful pass,
the page itself; a person must confirm each label (O1: agents propose, a person confirms). "Needs a person" means I
couldn't tell.

### 4.1 Musts

| Item | Met (proposed) | Not met (proposed) | Needs a person | False positives found | Couldn't check |
|---|---|---|---|---|---|
| `cookie-consent` | alnatura, biodomov, hornbach, hugendubel, manufactum, otto, pilulka, tchibo (8) | andreashop (Meta Pixel, Clarity, Mixpanel before a choice), datart, hej, nay (Bing UET, Clarity, Google Ads before a choice), jako-o (no reject on the first layer) (5) | martinus, gorila (`_ga_master` cookie before a choice: first-party, GA-like name); dm (`_GRECAPTCHA` from google.com) | **open:** rossmann, sport-schuster (Cloudflare `__cf_bm`/`_cfuvid` on third-party hosts, E1b); zalando (firewall 403 reported as fail, E9) | bux (page timed out) |
| `company` | — | — | — | hornbach before the fix (its imprint is in declarative shadow DOM, E11) | **all** sites: the judge was unreachable (E0, fixed on the engine branch, not here) |
| `privacy` | alnatura, andreashop, bux, datart, hej, hugendubel, jako-o, manufactum, martinus, otto, sport-schuster (11) | — | biodomov (a portal: no policy link on its pages); nay, pilulka (the cart page `/kosik` links no policy) | **open:** hornbach (policy in declarative shadow DOM, E11), tchibo (policy text loaded by script, E8), gorila (product pages declare `lang="en"` and carry English titles; the language fallback reads the home page but not them). **Fixed:** gorila home page (`lang="en"` on Slovak text), dm and rossmann (app shell / bot challenge now `error`) | dm, rossmann, zalando |
| `terms` | alnatura, andreashop, bux, datart, gorila, hej, hornbach, hugendubel, jako-o, manufactum, martinus, nay, pilulka, sport-schuster, tchibo (15) | — | biodomov (sells? a price on a portal page) | **Fixed:** gorila (`lang="en"`), dm, rossmann. Not a false positive but a miss: otto.de is `na` (its home page shows no sales sign in the served HTML) | dm, rossmann, zalando |
| `lawful-de/impressum` | alnatura, hugendubel, jako-o, manufactum, otto, sport-schuster, tchibo (7) | — | hornbach (passes, but its imprint sits in shadow DOM the SDK doesn't read: E11) | **Fixed:** otto ("AG Hamburg HRB …": the court abbreviated as AG; the register number now suffices, the court is in the manual list); jako-o read "Google Inc." as the operator (now the first German legal form); dm, rossmann (now `error`) | dm, rossmann, zalando |

**Verdict on the proposed labels: no `must` meets the bar yet.** The verified labels, and the bar applied, are in §4.3.
- `cookie-consent` has 8 met and 5 not-met proposed labels, but 3 open false positives, all engine-side (E1b, E9).
- `privacy` has 3 open false positives, two engine-side (E8, E11) and one pack-side (the language of listing pages).
- `terms` and `impressum` have no false positive left, but no not-met site either: big shops meet them. Their not-met labels
  need small sites (a local business without an imprint, a shop whose terms are a PDF), which the recorded corpus (row 9)
  should hold.
- `company` is unmeasured until E0 reaches this branch.

### 4.3 Verified labels and the bar (2026-12-12)

An independent verifier re-checked every proposed label live (curl with a browser user agent, and headless Chromium: a
fresh context, tracker requests and cookies recorded before any click, then reject clicked and a second page loaded).
Verdicts: **confirmed met**, **confirmed not met**, **disagrees**, **needs a person**. Counts are of distinct sites:
datart.sk and hej.sk now redirect to nay.sk, so the three are one site. No label was upgraded to reach a count.

| Item | Confirmed met | Confirmed not met | Disagrees | Needs a person | False positives (check fails a confirmed met) |
|---|---|---|---|---|---|
| `cookie-consent` | 2: alnatura, biodomov | 3: andreashop, nay (= datart, hej), jako-o | manufactum: proposed met, the site tracks (Exactag through `ext.manufactum.de` before any choice and after reject); the check passed it, a **false negative**, fixed in v3 | 5: hornbach (CAPTCHA), hugendubel (trbo requests before and after reject), otto (`/exactag-customer-tracking/tags` before and after reject, first-party IDs), pilulka (first-party `_sa` cookies), tchibo (Kameleoon A/B cookie, `exactag.js` from `ctagm.tchibo.de` before and after reject) | 0 |
| `privacy` | 10: alnatura, andreashop, bux, nay (= datart, hej), hugendubel, jako-o, manufactum, martinus, otto, sport-schuster (the verifier's note says 9; its rows name these 10) | 0 | — | — | 0 |
| `terms` | 11: andreashop, bux, nay (= datart, hej), gorila, hugendubel, jako-o, manufactum, martinus, pilulka, sport-schuster, tchibo | 0 | alnatura: proposed met, sells nothing online, so `na`; the check said met (fixed in v6) | hornbach (CAPTCHA) | 0 |
| `company` | — | — | — | never labelled (unmeasured until E0) | — |
| `lawful-de/impressum` | 7: alnatura, hugendubel, jako-o, manufactum, otto, sport-schuster, tchibo | 0 | — | — | 0 |
| `lawful-de/dispute-resolution` (should) | 7: alnatura, hugendubel, jako-o, manufactum, otto, sport-schuster, tchibo | 0 | — | — | 0 |
| `lawful-sk/adr` (should) | 5: andreashop, bux, nay (= datart, hej), martinus, pilulka | 0 | — | biodomov (a magazine: a trader selling to consumers, or out of scope?) | 0 |

`withdrawal-function`, `consent-withdrawal` and `accessibility-statement` were not verified: their proposed labels in
§4.2 stay unconfirmed.

After the v3 fix, the check fails tchibo.de on `cookie-consent` (its `exactag.js` loads before any choice and after
reject); the label stays "needs a person". otto.de's Exactag runs through a path of its own (`/exactag-customer-tracking/`),
not the vendor's file name, so the check still passes it: a person decides, and if it is tracking, the rule to add is a
general one (a request that sets or sends the vendor's cookies), not otto's path.

**The bar, applied.** A must ships only with zero false positives on at least 5 confirmed met and 5 confirmed not-met
distinct real sites. None of the five has it, so all five are **should in the first release of their area** (lawful-eu v2, lawful-de
v2), each with a `severity` changelog entry, "back to must when it has the labels". Lawful ships with no must.

| Item | Met / not met (confirmed, distinct) | Missing |
|---|---|---|
| `cookie-consent` | 2 / 3 | 3 met, 2 not met |
| `privacy` | 10 / 0 | 5 not met |
| `terms` | 11 / 0 | 5 not met |
| `company` | 0 / 0 | 5 met, 5 not met |
| `lawful-de/impressum` | 7 / 0 | 5 not met |

**How to collect the missing labels.** The big shops meet the policy duties, so the not-met labels come from small
sites:
- `privacy`, `terms`, `company`, `impressum` not met: small shops and local businesses that sell online, picked at
  random rather than for a suspected gap: Shoptet, WooCommerce and Shopify shops from the Slovak and German shop
  directories (heureka.sk / idealo.de listings with few reviews), craftsmen and restaurants with an order form. A shop
  whose terms are a PDF, whose imprint lacks a register number, or whose policy is a one-liner is a not-met candidate.
- `cookie-consent` met: small sites with no tracker at all (a static brochure site) and shops with a working reject
  (Cookiebot or OneTrust set up with reject on the first layer); not met: sites that load Google Analytics or the Meta
  Pixel on page load, common among small shops.
- `company` met and not met: run it now that E0 is merged; Slovak shops with IČO and IČ DPH in the footer (met), sites
  that show only a brand and a contact form (not met).
- Each label: the agent proposes from the evidence, the independent verifier confirms live, and a person decides every
  "needs a person". The recorded corpus (row 9) keeps them so the next change is measured on the same sites.

### 4.2 Shoulds (no bar; what the run showed)

- `withdrawal-function`: met on hornbach, hugendubel, jako-o, sport-schuster, tchibo, andreashop, gorila, martinus; not met on
  bux, nay, pilulka, manufactum (needs a person: the function may sit in the account only); datart and hej read one page
  only. **Fixed:** alnatura was taken for a shop by an article slug ("preise-und-auszeichnungen") and an image's alt
  text; link texts over 40 characters and path segments over 20 no longer count as a sales sign.
- `dispute-resolution`: met on hugendubel, jako-o, manufactum, otto, sport-schuster, and after the fix alnatura and tchibo
  (**fixed:** "… teilnimmt und hierzu auch nicht verpflichtet ist" in the third person, and "Schlichtungsverfahren");
  hornbach unreadable (E11).
- `consent-withdrawal`: met on datart, gorila, hej, hugendubel, martinus, nay, otto, rossmann, sport-schuster, tchibo; not met
  (needs a person) on andreashop, dm, jako-o, manufactum. **Fixed:** pilulka, whose control is on its cookie policy, while
  the probe followed the privacy policy linked first.
- `accessibility-statement`: met on 10 sites; not met on andreashop, biodomov, bux, hugendubel, jako-o, manufactum.
  **Fixed:** hornbach's "Barrierefreies Bad" (a bathroom) taken for a statement link.
- `lawful-sk/adr`: met on andreashop, bux, datart, hej, martinus, nay, pilulka without the judge (the SOI path); gorila
  reached the judge (E0); biodomov not met.

Two more engine requests came out of the run: **E8** (read a legal page as a browser renders it when its served HTML lacks
the text: tchibo's policy, dm's whole site) and **E10** (a bot challenge served with status 200, rossmann's "Client
Challenge", is a firewall answer, not the site) and **E11** (`visibleText` skips every `<template>`, but browsers render
`<template shadowrootmode>`: hornbach's legal pages).

## 5. Engine requests (out of this session's scope; written for the engine session)

- **E0 (critical: blocks two Lawful items) `engine/core/checks/kinds/ai.ts:514` `unreadable`:** since `dff03dc0b`
  (2026-12-09) a judge call with `pages: []` on an asset without a `path` returns `error` "this check has nothing to
  read". `lawful-eu/company` (must) and `lawful-sk/adr` give the judge only the facts they extracted, in the prompt, on
  purpose (page text never reaches the judge as instructions). So neither can be met today: every site whose facts pass
  the deterministic gates is "couldn't measure". Fix: `unreadable` applies only when the check asks for pages or a repo
  and gets none, not when its material is in the prompt. Test: `ai({ pages: [], prompt: facts })` on a website asset
  reaches the judge. **Fixed** by the engine session on `claude/engine-free-scan-716180` (commit `02e1b60`, not yet
  merged here); both items already declare `cost: model`, which `ai()` now requires. Until the branches meet,
  `lawful-sk/adr`'s deterministic SOI path (new in v4) is the only way it can be met here, and `company` is unmeasured
  in the precision table.

- **E1b (critical: false positives on a must) `engine/core/checks/web/trackers.ts:59` `trackingCookie`:** every
  third-party cookie counts as tracking. Cloudflare's bot-management cookies (`__cf_bm`, `_cfuvid`, `cf_clearance`),
  set on third-party hosts the page loads (a consent manager's CDN, a survey widget), are strictly necessary security
  cookies, not trackers; on the precision run they alone failed `lawful-eu/cookie-consent` on rossmann.de (`__cf_bm`
  from cookiepro.com and qualtrics.com) and sport-schuster.de (`__cf_bm`, `_cfuvid` from openai.com). Fix: a short,
  sourced list of infrastructure cookies by name that are never tracking (Cloudflare's own docs call them strictly
  necessary), tested in the engine. `_GRECAPTCHA` (dm.de) is contested: leave it counted, a person decides.
- **E8:** a legal page whose served HTML lacks its text (loaded by script, as tchibo.de's privacy policy) is read as
  empty and fails; read it in the browser when the served text is short of the page, or report `error`.
- **E10:** a bot challenge served with status 200 (rossmann.de's "Client Challenge") should be told apart like a 403
  challenge (`just-standards/sdk/firewall`). `sdk/legal`'s `rendersInBrowser` catches it today only because it has no links.
- **E11 `engine/core/checks/web/text.ts:10`:** `UNSEEN` skips every `template`, but a browser renders
  `<template shadowrootmode>` (declarative shadow DOM, Stencil and Lit SSR). hornbach.de's imprint, terms and privacy
  policy are there, so every text check reads its pages as empty.
- **E9 browser kind:** a firewall's 403 on the visited page (zalando.de) is reported as `fail` ("/ answered 403") by
  `cookie-consent` and `consent-withdrawal`; it is "couldn't check" (`error`), as `http` checks already say "challenged".
- **E1 `trackers.ts:36` (done, decision 7.2):** `gcs=G100` hits were dropped as "no tracker". Under the EDPB's Guidelines 2/2023 a request
  that reads the device before consent is in Art. 5(3)'s scope whatever it stores. Proposal: keep G100 hits as
  trackers in a separate class (`cookieless`), reported by `cookie-consent` as "Google's cookieless pings before any
  choice", behind a version bump of `cookie-consent` (tightened). Decided (7.2): they count; done in `trackerOf`, `cookie-consent` v3 tightened.
- **E2:** session-recording and fingerprinting detection (Blacklight's canvas fingerprinting and keystroke capture) in
  the browser kind, for proposal 9.
- **E3 `model.ts` `fixtureProblems`:** a `manual:` list is read as a path to the `manual` state and asks for a test
  expecting `manual`. A list is what a person reviews beside a met result, not a state the script returns, and the
  engine can't return `manual` yet. Ask for a `manual` fixture only when the script returns it (and, once row 3 lands,
  test the list's presence in the report once, in the engine). Until then every Lawful item shows this warning.
- **E4 `basis`:** a source `type: court` (CJEU, BGH, LG) for case law that defines a duty (Planet49, Google Fonts),
  never sufficient alone for Lawful.
- **E5 `sources --add`:** EUR-Lex answers the checker with a 202 challenge, so new EUR-Lex sources can't be locked.
  This session locked only URLs already read before (same page, another `#fragment`) and dropped one new source
  (Directive 2023/2673; Art. 11a is cited from the consolidated CRD instead). EUR-Lex offers its documents through its
  own web service and Cellar; reading sources from there would be the fix, not a different user agent.
- **E6 `features.ts`:** a `sells` feature (`checkout` in §3 of the model): `lawful-eu/sells.ts` holds the home-page
  sales sign three items share; as a feature, `na` would be the engine's and the score would show it.
- **E7 company's pass needs the AI judge, so it has no met fixture:** once E0 lands, a fake judge
  (`STANDARDS_CLAUDE_BIN` pointed at a script, as the Found session's `fakeJudge`) gives it one; an SDK helper
  `just-standards/sdk/testing/judge` would spare every pack its own copy.

## 6. Proposals (missing checks, in the order I'd add them)

5. `cookie-consent` second layer: open settings, read pre-ticked categories; and a visual check of reject vs accept
   (size, contrast) with a fixed rule, not a model.
6. `privacy` substance by a model (`cost: model`): legal basis, retention, recipients, transfers, read from the policy.
7. Forms that collect personal data link the privacy policy near the submit button.
8. Third-party embeds before consent (Google Fonts from `fonts.googleapis.com`, YouTube, Maps): a `should` in
   `lawful-eu`, basis GDPR Art. 6 and 44 with the DSK Orientierungshilfe Telemedien (regulator).
9. Session recording and fingerprinting before consent (Blacklight).
10. The model withdrawal form in the terms of a shop.
11. The order button ("order with obligation to pay", BGB § 312j(3)): a journey to the last step, January.
12. Prior price of an announced reduction (PID Art. 6a): on product pages with a struck-through price, the text "lowest
    price of the last 30 days" near it. Precision risk: struck-through RRP comparisons are allowed.
13. Unit price beside the selling price for goods sold by quantity.
14. Reviews: how they are verified (UCPD Art. 7(6)), when the site shows reviews.
15. Geo-blocking.
16. Public-sector accessibility statement (WAD), once public bodies are detected.
17. MStV § 18(2) for editorial sites in Germany.

## 7. Open questions, decided (2026-12-12)
Each answer is the one the cited source supports; where the source is silent, the one that never passes what the
check couldn't measure.

1. **Severity of the new shoulds** (`withdrawal-function`, `consent-withdrawal`, `dispute-resolution`, `lawful-sk/adr`).
   **Decided: should until they reach the bar** of §4.3, like every must. Reason: the owner's bar (2026-12-12). The
   laws make them duties (CRD Art. 11a, GDPR Art. 7(3), VSBG § 36, zákon 108/2024 § 5(1)(q)), but a must needs the
   measured precision first. `dispute-resolution` (7 confirmed met) and `adr` (5) have no confirmed not-met site.
2. **E1, cookieless pings.** **Decided: they count as tracking before consent.** Reason: the EDPB's Guidelines 2/2023
   on the technical scope of Art. 5(3) of the ePrivacy Directive apply Art. 5(3) to gaining access to information on
   the device whether or not anything is stored, and treat tracking pixels and URL-based tracking as such cases; a
   `gcs=G100` hit sends the device's address, browser and the page before a choice. Applied in the engine's
   `trackerOf` (the evidence names it "cookieless ping, gcs=G100"); `cookie-consent` v3 is tightened and its recipe no
   longer calls the ping a pass. E1 is closed.
3. **Sole traders (`company`, `impressum`).** **Decided: an operator the page names ("Prevádzkovateľ: Ján Novák") with
   an address and an e-mail address but no legal form and no register ID is couldn't check, not fail; with no name at
   all it fails.** Reason: Directive 2000/31/EC Art. 5(1)(a)-(c) asks every
   provider for its name, address and e-mail address, but Art. 5(1)(d) asks for the register and number only where
   the provider is registered in a trade or similar public register. The check can't tell an unregistered trader from
   a company that hides its entry, so it neither passes nor fails (`company` v5; once the engine has the `manual`
   state, this path returns it). `impressum` already asks for the register only of a registered legal form: DDG § 5(1)
   Nr. 4 has the same condition.
4. **Accessibility in Lawful's report.** **Decided: Lawful's report links Usable's EN 301 549 results; it doesn't
   measure them again.** Reason: the EAA makes conformance a duty (Art. 4 with Annex I), not only the statement
   (Art. 13(2), Annex V), so Lawful's reader is owed that result; one measurement, in Usable, keeps the two from
   disagreeing. This is report work in the web app, not a pack change.
5. **Slovak complaints procedure (reklamačný poriadok).** **Decided: no item.** Reason: no provision has been read that
   asks for it as a separate document since zákon č. 108/2024 replaced 250/2007, and an item without a source to cite
   would fail sites on a duty nobody read. A person reads the act's provisions on complaints first; only a cited
   provision makes it an item.
6. **The two EDPB sources read as `changed`.** **Decided: the lock stays as it is until a person re-reads them.**
   Reason: `standards sources --update` records a change as read; running it unread would cite text nobody checked.
