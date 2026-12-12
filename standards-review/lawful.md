# Lawful: review of the checks (2026-12-12)

Scope: the packs of the Lawful area, EU first, then Germany and Slovakia. Before this review they were one pack, `legal-eu`
(7 items). After it:

| Pack | Jurisdiction | Items |
|---|---|---|
| `lawful-eu` | `eu` | cookie-consent (must), consent-withdrawal (should, new), company (must), privacy (must), terms (must), withdrawal-function (should, new), accessibility-statement (should) |
| `lawful-de` | `de` | impressum (must, new), dispute-resolution (should, new) |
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
| EDPB 2/2023 (technical scope of Art. 5(3)) | pixels, URL tracking and cookieless pings before consent need consent too | partial | engine treats Consent Mode's `gcs=G100` ping as no tracker (`engine/core/checks/web/trackers.ts:36`): engine request E1; named in `cookie-consent`'s manual list |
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
| DDG § 5 (formerly TMG § 5) | the Impressum: name, address, e-mail, representative, register, VAT ID, easy to find and always reachable | covered | `lawful-de/impressum` (new, must) |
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

**Verdict: no `must` meets the bar yet.**
- `cookie-consent` has 8 met and 5 not-met proposed labels, but 3 open false positives, all engine-side (E1b, E9).
- `privacy` has 3 open false positives, two engine-side (E8, E11) and one pack-side (the language of listing pages).
- `terms` and `impressum` have no false positive left, but no not-met site either: big shops meet them. Their not-met labels
  need small sites (a local business without an imprint, a shop whose terms are a PDF), which the recorded corpus (row 9)
  should hold.
- `company` is unmeasured until E0 reaches this branch.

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
- **E1 `trackers.ts:36`:** `gcs=G100` hits are dropped as "no tracker". Under the EDPB's Guidelines 2/2023 a request
  that reads the device before consent is in Art. 5(3)'s scope whatever it stores. Proposal: keep G100 hits as
  trackers in a separate class (`cookieless`), reported by `cookie-consent` as "Google's cookieless pings before any
  choice", behind a version bump of `cookie-consent` (tightened). The legal reading is contested; the owner decides.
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

## 7. Open questions for the owner

1. **Severity of the new shoulds.** `withdrawal-function`, `consent-withdrawal`, `dispute-resolution` and `lawful-sk/adr`
   are legal duties; they are `should` until they reach the precision bar (5 met and 5 not-met real labels). Promote
   after labelling?
2. **E1, cookieless pings.** Count Consent Mode's denied pings as tracking before consent (EDPB 2/2023), or keep
   Google's reading? It changes `cookie-consent`'s results on many sites.
3. **Sole traders (company, impressum).** A trader in no register can't show a legal form or register ID; `company`
   fails them today (listed in its manual list). With the `manual` state (row 3), that path should return `manual`
   instead of `fail`. Agree?
4. **Accessibility in Lawful's report.** Link Usable's EN 301 549 results from Lawful's accessibility statement, or
   leave them only in Usable?
5. **Slovak complaints procedure (reklamačný poriadok).** Which provision asks for it as a separate document since
   108/2024 replaced 250/2007? A person should read the act before an item is written.
6. **The two EDPB sources** (Cookie Banner Taskforce report, Guidelines 05/2020) read as `changed` by
   `standards sources`; a person must re-read them and run `--update --pack lawful-eu`.
