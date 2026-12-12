# Usable: review of the checks (2026-12-12)

Scope: the one pack of the Usable area, `accessibility` (version 6 → 7). Before this review it had 7 items, one of them
`axe`, a single must over every axe-core rule. After it, 16 items:

| Group | Item | Severity | What it reads | Status |
|---|---|---|---|---|
| visual | `contrast` | must | axe `color-contrast`, `link-in-text-block`, 5 pages | new (from `axe`) |
| visual | `target-size` | should | axe `target-size`, 5 pages | new (from `axe`) |
| visual | `reflow` | should | a probe at 320 CSS px, 3 pages | new |
| names | `control-names` | must | axe name rules for buttons, links, custom controls, frames, 5 pages | new (from `axe`) |
| names | `image-alternatives` | must | axe text-alternative rules for images, SVG, image buttons, objects, areas, 5 pages | new (from `axe`) |
| names | `alt-text` | should | the crawl's `<img>` alt text: missing and junk | kept; now requires `image-alternatives` |
| forms | `form-labels` | must | axe `label`, `select-name`, 5 pages | new (from `axe`) |
| forms | `input-purpose` | should | axe `autocomplete-valid`, 5 pages | new (from `axe`) |
| markup | `markup` | should | axe ARIA, list, table, language-of-parts, label-in-name and inline-spacing rules, 5 pages | new (from `axe`) |
| media | `media` | should | axe `no-autoplay-audio`, `meta-refresh`, `blink`, `marquee`, 5 pages | new (from `axe`) |
| page | `html-lang` | must | the crawl's `<html lang>` against the copy's language | kept, v5 |
| page | `viewport` | must | the crawl's pages read again as a phone: device width, zoom allowed | kept, v3 (a script now) |
| interaction | `keyboard` | must | Tab through the home page's header and forms, visible focus (styles, then pixels), no trap | kept, v3 |
| interaction | `focusable-content` | should | axe scrollable regions, frames, aria-hidden focus, nested controls, bypass, 5 pages | new (from `axe`) |
| interaction | `reduced-motion` | nice | the home page with `prefers-reduced-motion: reduce` | kept |
| interaction | `skip-link` | should | the first Tabs on 3 pages, and Enter on the link | kept |

The nine axe items share one page load and one axe run per page (same pages, `sample: 4`, desktop viewport, no probe), so
the split costs no extra visits. `axe` is removed, not aliased: no one new item measures what it measured, so its
saved results don't carry over (changelog entry 7).

Every finding is evidence of what the check saw ("axe found `button-name` ×2 on /fleet"), never "accessible",
"compliant" or "WCAG conformant". Every item now has a `manual:` list of what automation leaves to a person, so a met
item never claims more than it checked. Automated tools find a part of what WCAG asks; the pack description says so.

## 1. Coverage matrix

Legend: **covered** (by the item named), **partial** (the item reads part of it; the rest is in its `manual:` list),
**manual** (no check can decide it; it is in the `manual:` list named), **missing** (a check could read it and none
does yet: a proposal in section 5), **elsewhere** (another area's item), **rejected** (with the reason).

### WCAG 2.2, levels A and AA (read 2026-12-12: https://www.w3.org/TR/WCAG22/, the Understanding pages each item cites)

| SC | Level | Name | Status | Item / reason |
|---|---|---|---|---|
| 1.1.1 | A | Non-text Content | partial | `image-alternatives` (missing alternatives, rendered), `alt-text` (missing and junk alt across the crawl); meaning in both `manual:` lists |
| 1.2.1 | A | Audio-only and Video-only | manual | `media` manual (transcript) |
| 1.2.2 | A | Captions (Prerecorded) | manual | axe's `video-caption` can't fail: with no captions track it returns "needs review" (`captionEvaluate`, axe-core 4.14.1). In `media`'s manual list; engine need E1 |
| 1.2.3 | A | Audio Description or Media Alternative | manual | `media` manual |
| 1.2.4 | AA | Captions (Live) | rejected | live streams are rare on the sites we scan and need a person watching; no signal a check can read |
| 1.2.5 | AA | Audio Description (Prerecorded) | manual | `media` manual |
| 1.3.1 | A | Info and Relationships | partial | `markup` (ARIA, lists, tables), `form-labels`; headings and landmarks in `markup` manual; engine need E2 for heading rules |
| 1.3.2 | A | Meaningful Sequence | manual | `markup` manual |
| 1.3.3 | A | Sensory Characteristics | missing | proposal P6 (an AI read of instructions, `cost: model`) |
| 1.3.4 | AA | Orientation | manual | `reflow` manual; axe's `css-orientation-lock` is experimental and doesn't run (engine need E2) |
| 1.3.5 | AA | Identify Input Purpose | partial | `input-purpose` (tokens valid); presence in its manual list |
| 1.4.1 | A | Use of Color | partial | `contrast` (`link-in-text-block`); the rest in its manual list |
| 1.4.2 | A | Audio Control | partial | `media` (`no-autoplay-audio`, which axe often leaves for review when it can't read the duration) |
| 1.4.3 | AA | Contrast (Minimum) | partial | `contrast`; text over images and gradients axe leaves for review: manual list, engine need E1 |
| 1.4.4 | AA | Resize Text | partial | `viewport` (zoom not blocked or capped); text-only zoom in its manual list |
| 1.4.5 | AA | Images of Text | manual | `image-alternatives` manual |
| 1.4.10 | AA | Reflow | covered | `reflow` (new): no sideways scroll and no text cut off at 320 CSS px, 3 pages; desktop at 400 % in its manual list |
| 1.4.11 | AA | Non-text Contrast | partial | `keyboard` fails an invisible focus ring; icons and input borders in `contrast` manual; proposal P4 |
| 1.4.12 | AA | Text Spacing | partial | `markup` (`avoid-inline-spacing`); clipping under the spacing style sheet in its manual list; proposal P5 |
| 1.4.13 | AA | Content on Hover or Focus | manual | `reflow` manual |
| 2.1.1 | A | Keyboard | partial | `keyboard` (header and first two screens' forms, home page), `focusable-content` (scrolling regions, frames) |
| 2.1.2 | A | No Keyboard Trap | covered | `keyboard` |
| 2.1.4 | A | Character Key Shortcuts | manual | `focusable-content` manual |
| 2.2.1 | A | Timing Adjustable | partial | `media` (`meta-refresh`); session time limits in its manual list |
| 2.2.2 | A | Pause, Stop, Hide | partial | `media` (`blink`, `marquee`), `reduced-motion` (only with the reduce preference); carousels in `media` manual |
| 2.3.1 | A | Three Flashes or Below Threshold | manual | `media` manual |
| 2.4.1 | A | Bypass Blocks | covered | `focusable-content` (`bypass`: a landmark, heading or skip link), `skip-link` (stricter, should) |
| 2.4.2 | A | Page Titled | elsewhere | `seo/titles` (Found) reads every crawled page's title; axe's `document-title` is left to it |
| 2.4.3 | A | Focus Order | manual | `keyboard`, `focusable-content` manual |
| 2.4.4 | A | Link Purpose (In Context) | partial | `control-names` (`link-name`); what the name says in its manual list |
| 2.4.5 | AA | Multiple Ways | missing | proposal P8 (low) |
| 2.4.6 | AA | Headings and Labels | manual | `markup`, `form-labels` manual; engine need E2 for `empty-heading` |
| 2.4.7 | AA | Focus Visible | covered | `keyboard` (home page header and forms) |
| 2.4.11 | AA | Focus Not Obscured (Minimum) | manual | `keyboard`, `focusable-content` manual; proposal P1, engine need E4 |
| 2.5.1 | A | Pointer Gestures | manual | `target-size` manual |
| 2.5.2 | A | Pointer Cancellation | manual | `target-size` manual |
| 2.5.3 | A | Label in Name | partial | `markup` (`label-content-name-mismatch`) |
| 2.5.4 | A | Motion Actuation | rejected | needs device motion; no site we scan is driven by shaking |
| 2.5.7 | AA | Dragging Movements | manual | `target-size` manual |
| 2.5.8 | AA | Target Size (Minimum) | partial | `target-size` (desktop layout); the phone layout in its manual list (engine need E6) |
| 3.1.1 | A | Language of Page | covered | `html-lang` (crawl: a real tag, and the copy is in it); axe's lang rules are left to it |
| 3.1.2 | AA | Language of Parts | partial | `markup` (`valid-lang`: tags are real); unmarked passages in `html-lang` manual |
| 3.2.1 | A | On Focus | manual | `focusable-content` manual; proposal P2 |
| 3.2.2 | A | On Input | manual | `focusable-content` manual |
| 3.2.3 | AA | Consistent Navigation | missing | proposal P7 |
| 3.2.4 | AA | Consistent Identification | manual | not in a list yet: a person compares icons and labels across pages (open question 4) |
| 3.2.6 | A | Consistent Help | missing | proposal P7 |
| 3.3.1 | A | Error Identification | manual | `form-labels` manual; needs a form sent (the journey kind, Converts) |
| 3.3.2 | A | Labels or Instructions | partial | `form-labels` (a label exists); clarity in its manual list |
| 3.3.3 | AA | Error Suggestion | manual | `form-labels` manual |
| 3.3.4 | AA | Error Prevention (Legal, Financial, Data) | manual | needs the journey kind; not in a list yet (open question 4) |
| 3.3.7 | A | Redundant Entry | manual | needs a multi-step form; not in a list yet (open question 4) |
| 3.3.8 | AA | Accessible Authentication (Minimum) | missing | proposal P3 (`applies_when: login`) |
| 4.1.1 | — | Parsing | rejected | obsolete and removed in WCAG 2.2; axe dropped its parsing rules except `duplicate-id-aria` (in `markup`) |
| 4.1.2 | A | Name, Role, Value | partial | `control-names`, `form-labels`, `markup`, `focusable-content`; div-based controls axe can't see in `control-names` manual |
| 4.1.3 | AA | Status Messages | manual | `form-labels` manual |

AAA criteria are out of the pack's bar, with one exception kept from before: `reduced-motion` cites 2.3.3 (AAA) beside
2.2.2 (A), which is why it is `nice`.

### EN 301 549 V3.2.1 (read 2026-12-12: https://www.etsi.org/deliver/etsi_en/301500_301599/301549/03.02.01_60/en_301549v030201p.pdf)

| Clause | Subject | Status | Item / reason |
|---|---|---|---|
| 9.1.1.1 – 9.4.1.3 | web content: WCAG 2.1 A and AA, clause by clause | as WCAG above | every item cites its 9.x.x.x clause in `basis` |
| 9.2.5.8 and the other WCAG 2.2 additions | — | — | not in V3.2.1 (WCAG 2.1); axe tags `target-size` `EN-301-549v4`. `target-size` cites WCAG 2.2 only |
| 5 | generic requirements (closed functionality, biometrics, activation of accessibility features) | rejected | about ICT hardware and closed products, not a website |
| 6 | two-way voice communication | rejected | only for sites that offer calls in the browser (WebRTC); none in scope |
| 7.1 – 7.3 | captions and audio description in players, user controls for them | manual | `media` manual (captions, embedded players) |
| 10 | non-web documents (PDFs a site links) | missing | proposal P9; engine need E7 (an SDK PDF reader) |
| 11 | software | rejected | web apps are held to clause 9; native apps aren't scanned |
| 12.1.1, 12.2.2 – 12.2.4 | documentation of accessibility features, accessible support services | elsewhere | Lawful: `legal-eu/accessibility-statement` (moving to `lawful-eu`) reads the statement the EAA's Annex V asks for; not duplicated here |

### axe-core 4.14.1 rules the engine runs (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`; read from the package and https://raw.githubusercontent.com/dequelabs/axe-core/develop/doc/rule-descriptions.md)

`packs/accessibility/axe-rules.test.ts` holds this table to the item files: every rule the engine runs has exactly one
owner, so a rule added by an axe upgrade fails the pack's tests until someone assigns it.

| Rule | Impact | SC | Item |
|---|---|---|---|
| `color-contrast` | serious | 1.4.3 | `contrast` |
| `link-in-text-block` | serious | 1.4.1 | `contrast` |
| `target-size` | serious | 2.5.8 | `target-size` |
| `button-name` | critical | 4.1.2 | `control-names` |
| `link-name` | serious | 2.4.4, 4.1.2 | `control-names` |
| `input-button-name` | critical | 4.1.2 | `control-names` |
| `aria-command-name` | serious | 4.1.2 | `control-names` |
| `aria-input-field-name` | serious | 4.1.2 | `control-names` |
| `aria-toggle-field-name` | serious | 4.1.2 | `control-names` |
| `summary-name` | serious | 4.1.2 | `control-names` |
| `frame-title` | serious | 4.1.2 | `control-names` |
| `image-alt` | critical | 1.1.1 | `image-alternatives` |
| `input-image-alt` | critical | 1.1.1, 4.1.2 | `image-alternatives` |
| `role-img-alt` | serious | 1.1.1 | `image-alternatives` |
| `svg-img-alt` | serious | 1.1.1 | `image-alternatives` |
| `object-alt` | serious | 1.1.1 | `image-alternatives` |
| `area-alt` | critical | 2.4.4, 4.1.2 | `image-alternatives` |
| `label` | critical | 4.1.2 | `form-labels` |
| `select-name` | critical | 4.1.2 | `form-labels` |
| `autocomplete-valid` | serious | 1.3.5 | `input-purpose` |
| `aria-allowed-attr`, `aria-braille-equivalent`, `aria-conditional-attr`, `aria-deprecated-role`, `aria-prohibited-attr`, `aria-required-attr`, `aria-roles`, `aria-roledescription`, `aria-valid-attr`, `aria-valid-attr-value`, `aria-tab-name`, `aria-tooltip-name`, `duplicate-id-aria`, `frame-title-unique` | minor to critical | 4.1.2 | `markup` |
| `aria-hidden-body`, `aria-required-children`, `aria-required-parent`, `list`, `listitem`, `definition-list`, `dlitem`, `td-headers-attr`, `th-has-data-cells` | serious, critical | 1.3.1 | `markup` |
| `aria-meter-name`, `aria-progressbar-name` | serious | 1.1.1 | `markup` |
| `form-field-multiple-labels` | moderate | 3.3.2 | `markup` |
| `label-content-name-mismatch` | serious | 2.5.3 | `markup` |
| `valid-lang` | serious | 3.1.2 | `markup` |
| `avoid-inline-spacing` | serious | 1.4.12 | `markup` |
| `scrollable-region-focusable`, `frame-focusable-content`, `server-side-image-map` | minor, serious | 2.1.1 | `focusable-content` |
| `aria-hidden-focus`, `nested-interactive` | serious | 4.1.2 | `focusable-content` |
| `bypass` | serious | 2.4.1 | `focusable-content` |
| `no-autoplay-audio` | moderate | 1.4.2 | `media` |
| `meta-refresh` | critical | 2.2.1 | `media` |
| `blink`, `marquee` | serious | 2.2.2 | `media` |
| `video-caption`, `audio-caption` | — | 1.2.2, 1.2.1 | none: they never fail (needs review only); captions are in `media`'s manual list |
| `html-has-lang`, `html-lang-valid`, `html-xml-lang-mismatch` | serious, moderate | 3.1.1 | `html-lang` (a stricter crawl check of its own) |
| `meta-viewport` | moderate | 1.4.4 | `viewport` (a stricter crawl check of its own) |
| `document-title` | serious | 2.4.2 | `seo/titles` (Found) |
| `css-orientation-lock`, `p-as-heading`, `table-fake-caption`, `td-has-header` | — | 1.3.4, 1.3.1 | experimental: axe doesn't run them by tag (engine need E2) |

The must items keep to `serious` and `critical` impacts; the should items take every impact of their rules, since their
rules are the item's whole claim.

### Lighthouse accessibility audits (read 2026-12-12: https://raw.githubusercontent.com/GoogleChrome/lighthouse/main/core/config/default-config.js)

Lighthouse's automated accessibility audits are axe rules; its scored list maps to the table above, with these differences:

| Audit | Status | Item / reason |
|---|---|---|
| every WCAG-tagged audit (`aria-*`, `button-name`, `color-contrast`, `image-alt`, `label`, `link-name`, `list`, `meta-refresh`, `target-size`, `video-caption`, …) | as the axe table | — |
| `html-has-lang`, `html-lang-valid`, `meta-viewport`, `document-title` | covered elsewhere | `html-lang`, `viewport`, `seo/titles` |
| `skip-link` | covered | `skip-link` (stricter: shows on focus, moves focus) |
| `heading-order`, `empty-heading`, `landmark-one-main`, `tabindex`, `accesskeys`, `aria-dialog-name`, `aria-text`, `aria-treeitem-name`, `aria-allowed-role`, `presentation-role-conflict`, `image-redundant-alt`, `table-duplicate-name` | missing | axe's `best-practice` rules: the engine runs WCAG tags only, so an item naming one would never see it (engine need E2); then proposal P10, as practices (should) |
| `identical-links-same-purpose` | rejected | WCAG 2.4.9, AAA |
| manual audits: `focusable-controls`, `interactive-element-affordance`, `logical-tab-order`, `visual-order-follows-dom`, `focus-traps`, `managed-focus`, `use-landmarks`, `offscreen-content-hidden`, `custom-controls-labels`, `custom-controls-roles` | manual | `keyboard` (traps, order), `focusable-content`, `markup` and `control-names` manual lists |

### What else changed in the existing items

- `alt-text` (should): now `requires: [accessibility/image-alternatives]`, so a missing alt is reported once, by the
  must, and `alt-text` judges what the alt says. It stays `should`: its junk rules (the same alt on four images) are
  heuristics that can't reach a must's zero-false-positive bar.
- `html-lang`: tagged `accessibility` (it was `i18n, seo` only).
- Every source names its success criterion (`section: "SC 1.4.3"`) and the EN 301 549 clause; `reduced-motion` says
  2.3.3 is AAA.
- `pack.yml`'s description no longer promises "an accessibility statement" (Lawful checks it) nor "what the EAA asks"
  (a check gives evidence, not conformance).
- No check of an existing item changed, so no item version moved (changelog entry 7: `editorial` for them).

## 2. Changes

| Item | Change | Kind | Version |
|---|---|---|---|
| `axe` | split into the nine axe items below | removed | — |
| `contrast` | `color-contrast`, `link-in-text-block`; must | added | 1 |
| `control-names` | button, link, custom-control, summary and frame names; must | added | 1 |
| `image-alternatives` | image, SVG, image-button, object and area alternatives; must | added | 1 |
| `form-labels` | `label`, `select-name`; must | added | 1 |
| `markup` | ARIA validity, lists, tables, duplicate ARIA ids, unique frame titles, one label per field, label in name, `valid-lang`, inline spacing; should, every impact | added | 1 |
| `focusable-content` | scrollable regions, frames, aria-hidden focus, nested controls, server-side image maps, `bypass`; should | added | 1 |
| `media` | autoplaying audio, timed refresh, blink, marquee; should | added | 1 |
| `target-size` | WCAG 2.2's 24 px target size; should | added | 1 |
| `input-purpose` | valid autocomplete tokens; should | added | 1 |
| `reflow` | new probe: 320 CSS px, no sideways scroll, no text cut off by a hidden overflow, fixed and own-scrolling content allowed; should | added | 1 |
| `alt-text` | requires `image-alternatives`; `manual:` list; sections | editorial | 3 (same) |
| `html-lang` | tag `accessibility`; `manual:` list; EN 301 549 source; the SDK's language detector fixed (below) | fixed-false-positive | 4 → 5 |
| `keyboard` | focus judged by pixels where styles can't tell (a ring: the band around the element changes on 3+ sides while the blurred band holds still, recorded on that element through its `data-std-target` mark); frames aren't traps; a frame holding focus to the end is `error`; a target counts as missed only when Tab went past it; a hidden custom checkbox is looked at on its label | fixed-false-positive | 2 → 3 |
| `viewport` | a script that reads each crawled page as a phone gets it; a page answering 404 isn't judged; a page the phone can't read makes it `error`, never a pass on the rest | fixed-false-positive | 2 → 4 |
| `skip-link`, `reduced-motion` | `manual:` lists; sections; EN 301 549 source | editorial | same |
| SDK `language.ts` | Slovak and Czech count the short words they share (`a o v na do z s k za po od`), so a Slovak menu no longer reads as Portuguese while short Portuguese is still told; unit tests for both | `fix(sdk)`; i18n v8 (copy-language, locales-reachable v5) | — |
| SDK | `AXE_TAGS` exported; `axe-rules.test.ts` imports it | `feat(sdk)` | — |
| `reflow` | clipped text found under any box hiding its overflow, not only html and body (a carousel's peeking slide excepted) | fixed-false-positive | 1 → 2 |

**Severity.** The old `axe` must covered every serious or critical violation. The rules now in `markup`,
`focusable-content`, `media` and `target-size` (among them `aria-required-attr`, `aria-hidden-body`,
`aria-hidden-focus`, `bypass`, `scrollable-region-focusable`, `meta-refresh`) are `should`: recorded as a `severity`
change in the changelog. Reason: a must needs zero false positives on 5 met and 5 not-met labels; on 46 sites
`focusable-content` and `media` found nothing to label, `markup`'s `label-content-name-mismatch` flagged gov.uk and
bbc.co.uk, and `target-size` (WCAG 2.2) is beyond EN 301 549 V3.2.1. Each can move back to must once it shows its
precision (open question 1).

Every new item has a recipe with **Owning layer** and **Forbidden shortcuts**; the four new musts have a `verify.md`.
Every item's tests have a met fixture, a `junk:` fixture and a `manual` test of its list:

| Item | Junk fixture (the cheapest hack, which fails) |
|---|---|
| `contrast` | a fixed home page while an inner page keeps light grey text; a link told apart by a shade of colour only |
| `control-names` | `aria-label=" "` on an icon link |
| `image-alternatives` | `role="img"` on an SVG with no name |
| `form-labels` | an empty `<label for>` |
| `markup` | a made-up role (`role="lisst"`) to dodge the list rule |
| `focusable-content` | `aria-hidden="true"` over a menu whose links stay in the Tab order |
| `media` | a timed meta refresh in place of a server redirect |
| `target-size` | 23 px targets, a pixel short, packed together |
| `input-purpose` | two purposes in one autocomplete value |
| `reflow` | `overflow-x: hidden` on the page (no scroll, text cut off); a fixed-width viewport (shrunk, not reflowed) |

Plus `axe-rules.test.ts`: every rule the engine runs belongs to exactly one item, and no item names a rule axe lacks.

Sources: 12 new Understanding pages and EN 301 549 V3.2.1 locked with `standards sources --add --pack accessibility`.
`standards sources` reports MDN's `prefers-reduced-motion` page changed since it was locked (2026-12-06): it needs a
person to re-read it and run `--update`; I didn't accept it unread.

## 3. Precision on real sites (2026-12-12)

46 public sites, chosen to mix accessibility-mature sites (GOV.UK, NHS, W3C WAI, WebAIM, Deque, the A11Y Project, BBC,
MDN) with Slovak commercial and public sites of every size (e-shops, news, telcos, banks, transport, a state portal),
in three batches, every item run in one process as the engine runs it (`tmp/precision.ts`, not committed). Each "not
met" was then re-read node by node: axe re-run on the failing page with full node HTML, its failure summary and its
contrast data, and Chrome's own accessibility tree (CDP `Accessibility.getFullAXTree`) as a second opinion, independent
of axe, for unnamed buttons, links, images, fields and frames.

**Every label below is proposed by me, an agent; none is confirmed by a person yet** (the model: agents propose, a
person confirms). "verified" means I read the failing node and it shows the failure; "needs a person" means I could
not settle it. Nothing here is a fabricated label: where I couldn't tell, it says so.

### Musts

| Item | Met (proposed) | Not met, verified | Disputed or not reproduced (needs a person) | Wrong state | False "not met" among proposed labels | Bar (5 + 5, zero false) |
|---|---|---|---|---|---|---|
| `contrast` | 20: gov.uk, w3.org/WAI, a11yproject.com, webaim.org, nhs.uk, design-system.service.gov.uk, bbc.co.uk, deque.com, developer.mozilla.org, dm.sk, ikea.com/sk, gov.ie, aktuality.sk, cas.sk, kaufland.sk, nehnutelnosti.sk, posta.sk, profesia.sk, telekom.sk, topky.sk | 11: alza.sk (footer `#a4a4a4` on white, 2.49), bazos.sk (cookie buttons white on `#ff6600`, 2.93), datart.sk and nay.sk (one template, `#007bb8` on `#f6f6f6`, 4.29), lidl.sk (4.43), martinus.sk (Cookiebot white on `#33ab4e`, 2.96), orange.sk (3.01), pravda.sk (3.07), ryanair.com (`link-in-text-block`, 1.06 between link and text), slovensko.sk (4.45; link-in-text 2.16), zssk.sk (2.91) | heureka.sk, sme.sk: not reproduced on a second visit (ads and rotating content) | zara.com: "answered 403" reported as not met (E3) | 0 | **reached**, pending a person's confirmation |
| `control-names` | 17, among them gov.uk, nhs.uk, design-system, webaim.org, slsp.sk, tatrabanka.sk, posta.sk, ticketportal.sk (Chrome's tree: no unnamed button, link, field or frame on gov.uk, nhs.uk, design-system, webaim, slsp, tatrabanka) | 13: bazos.sk (`<a href="#"> </a>`), pravda.sk (button and link), 4ka.sk (icon button), modrykonik.sk (icon button), nay.sk (link around a hidden image), martinus.sk (empty B Corp link), nehnutelnosti.sk, slovensko.sk, ryanair.com, aktuality.sk (links and a paywall iframe), o2.sk and pelikan.sk (untitled iframes), profesia.sk; Chrome's tree agrees on each | lidl.sk: a collapsed breadcrumb link whose text is `display:none` and whose "…" comes from CSS; Chrome names it from the pseudo content, axe doesn't. sportisimo.sk: not reproduced | zara.com (E3) | 0 | **reached**, pending confirmation; lidl.sk decides whether a CSS-only "…" is a name |
| `image-alternatives` | 30+ | 8: 4ka.sk, aktuality.sk, lidl.sk, pelikan.sk, pravda.sk (`<img>` without alt), o2.sk (an `<img>` inside a web component), dm.sk (`<svg role="img" aria-hidden="false">` with no title), ryanair.com (focusable `svg` images with no name) | nay.sk, sme.sk: not reproduced | zara.com (E3) | 0 | **reached**, pending confirmation |
| `form-labels` | 35+ | 3: martinus.sk (rating radios), nay.sk (range inputs and a store select), slovensko.sk (a search field) | autobazar.eu: failed, but the site reset the connection on the second visit | zara.com (E3) | 0 | **not reached**: 3 of 5 not-met labels |
| `keyboard` (v3) | 17 after the fixes: gov.uk, nhs.uk, design-system, deque.com, bbc.co.uk, webaim.org, a11yproject.com, w3.org/WAI, ikea.com/sk, dm.sk, profesia.sk, posta.sk, ryanair.com, pravda.sk, bazos.sk, aktuality.sk, nehnutelnosti.sk | 2 verified by reading the page: cas.sk (the skip link stays off screen when focused), topky.sk (Tab walks through the closed off-canvas menu's links) | 12, by pixels but unconfirmed: alza, datart, nay, europcar, heureka, lidl, orange, slovensko, sme, telekom ("no visible focus"); kaufland, martinus ("never reach") | zssk.sk: `error` (the site's script broke the probe's evaluate) | **v2 had 6 false "not met"** (webaim, a11yproject, w3.org, bbc, and very likely ikea, dm), all fixed in v3; v3 has none known | **not reached**: the "not met" side needs a person; v3 is new |
| `viewport` (v3) | 5 re-run on v3: webaim.org, gov.uk, nhs.uk, bbc.co.uk, bazos.sk; 21 more met on v2 and not re-run | 3: ryanair.com (`user-scalable=no`), slovensko.sk (`maximum-scale=1.0, user-scalable=no`), nehnutelnosti.sk (`maximum-scale=1.0, user-scalable=0`), each read with curl as a phone | — | `error` where a firewall refused (alza.sk and w3.org refused the phone user agent; gov.ie, kaufland.sk, zara.com); aktuality.sk "Invalid URL" from the crawl | **v2 had 8 false "not met"**: alza.sk, bazos.sk and a w3.org page (desktop HTML without the tag; phones get it), bbc.co.uk and nhs.uk (a sitemap 404), gov.ie, kaufland.sk, zara.com (a firewall's 403). v3: none | **not reached**: 3 of 5 not-met labels |
| `html-lang` (v5) | 30+ | 1: europcar.sk (`lang="sk"` on English pages: /partners/local-partners, /fleetguide) | — | gov.ie, zara.com: `error` (403) | **v4 had 1**: slovensko.sk read as Portuguese, fixed in the SDK | **not reached**: 1 not-met label; it needs a corpus of untranslated sites |

### Shoulds (no bar; for the record)

| Item | Not met | Notes |
|---|---|---|
| `reflow` | bazos.sk (57 px), pravda.sk (a 468 px ad), slovensko.sk (590 px), sme.sk (5 px), ryanair.com (6 px), a11yproject.com (text cut off under `overflow-x: hidden`, seen in a screenshot) | the 5–6 px cases are real but slight; a block-box false case was fixed (the text's own extent is measured) |
| `target-size` | developer.mozilla.org, bazos.sk, sme.sk, slovensko.sk, w3.org/WAI | desktop layout only (E6) |
| `markup` | gov.uk, bbc.co.uk, ikea, heureka, alza, ryanair, sme | most from `label-content-name-mismatch`, a rule that flags any `aria-label` not containing the visible text; worth a person's look before it is trusted (open question 3) |
| `focusable-content`, `media`, `input-purpose` | none outside zara.com's 403 | — |

What the run showed about the engine: a firewall's 403 or a sitemap page's 404 becomes "not met" on every browser and
crawl item (E3), the most common wrong state in the run.

## 4. Engine needs (for the session that builds rows 0, 3, 5, 7)

- **E1. axe's "needs review" results.** `runAxe` keeps `resultTypes: ['violations']` (`engine/core/checks/web/browser.ts:446`).
  axe puts what it can't decide in `incomplete`: `video-caption` (never a violation), `color-contrast` over images and
  gradients, `no-autoplay-audio` when it can't read the duration. Keep `incomplete` per rule on the visit (id, nodes,
  targets), and let an axe expectation turn it into the `manual` state ("axe couldn't measure 3 texts over images on
  /fleet") instead of a silent pass. Then `media` can take `video-caption` back.
- **E2. Rules outside the WCAG tags.** `AXE_TAGS` is fixed; an `axe: { rules: [heading-order] }` filter never sees a
  `best-practice` or `experimental` rule, and the evidence still says "no … violations of heading-order". Run axe with
  the union of the WCAG tags and the rules the run's items name, and make `standards validate` fail a rule id axe
  doesn't have (the pack test does it for this pack only). Export the tag list through the SDK so the pack test needn't
  copy it.
- **E3. A page that answers 403 or 404 fails every browser and crawl item** (`browserCheck`, `engine/core/checks/kinds/browser.ts`
  "answered N"; the crawl kind, `engine/core/checks/kinds/crawl.ts:43`). In the run: zara.com's firewall 403 failed
  every axe item, bbc.co.uk's and nhs.uk's stale sitemap entries failed `viewport`. A 401, 403 or 429 is a firewall
  (`error`, as `htmlPages` already does); a sampled 404 is a broken link for Trustworthy, so take the next sitemap page.
  `viewport` now avoids it as a script; the axe items can't until the engine does.
- **E8. `closeBanner` doesn't reach a consent message in an iframe** (Sourcepoint on bbc.co.uk): focus stays in it, and
  every browser item reads the page under it. `keyboard` now reports `error` there; the axe items read the banner.
- **E9. The crawl's user agent** is `just-standards/0.1`; sites that serve phones their own HTML give it the desktop
  page. A `user_agent: phone` option on the crawl would let `viewport` go back to a declarative check.
- **E4. Focus not obscured (WCAG 2.4.11).** `Focus` records `shown` (a box in the viewport) but not whether another
  element covers it. Add `obscured: boolean`, from `elementFromPoint` at the box's corners and centre being neither the
  element nor inside it (the cookie banner closed first). Then proposal P1.
- **E5. Context change on focus (WCAG 3.2.1).** While tabbing, record a navigation or a new window opened by focus alone.
- **E6. axe at the phone viewport.** Target size and contrast differ on the phone layout; the nine axe items read the
  desktop one. A second shared visit at `mobile` for `target-size` (one more page load per page) once the budget allows.
- **E7. A PDF reader in the SDK** (`just-standards/sdk/pdf`): catalog `MarkInfo`, `StructTreeRoot`, `Lang`, `Title`,
  object streams included. Then proposal P9.

## 5. Proposals (not built here)

- **P1. `focus-not-obscured`** (should): on Tab, no focused control is wholly hidden by a sticky header or banner (2.4.11). Needs E4.
- **P2. `on-focus`** (should): tabbing never navigates or opens a window (3.2.1). Needs E5.
- **P3. `accessible-login`** (should, `applies_when: login`): password fields allow paste and password managers (no
  `autocomplete="off"`, no paste blocking), and no cognitive test without an alternative (3.3.8).
- **P4. `non-text-contrast`** (should): input borders and icon buttons at 3:1 against their background (1.4.11), from
  computed styles in a probe.
- **P5. `text-spacing`** (should): apply WCAG's text-spacing style sheet and fail text that gets clipped (1.4.12).
- **P6. `sensory-instructions`** (nice, `cost: model`): instructions that rely on shape, colour or position only (1.3.3).
- **P7. `consistent-navigation`** (should): the main navigation's links keep their order across the crawl (3.2.3), and
  a help or contact link sits in the same place on every page (3.2.6).
- **P8. `multiple-ways`** (nice): a site of more than a few pages offers search or a site map besides the menu (2.4.5).
- **P9. `documents`** (should): PDFs the site links are tagged, with a language and a title (EN 301 549 clause 10). Needs E7.
- **P10. `headings` and `landmarks`** (should, practice with the axe and Lighthouse docs as references): one `h1`,
  headings in order, no empty heading, content inside landmarks. Needs E2.

## 6. Items that belong elsewhere, and overlaps

- `legal-eu/accessibility-statement` (Lawful) is the EAA's legal duty (Annex V, the statement); this pack checks what a
  statement would claim. Not duplicated.
- `seo/titles` (Found) answers WCAG 2.4.2 Page Titled; `document-title` is left to it. If Found ever loosens it below
  "every page has a non-empty title", 2.4.2 needs an item here.
- `seo/one-h1` (Found) overlaps P10's headings: when P10 is built, one of them should imply the other.
- `alt-text` keeps its `seo` tag: alt text is image search's input too; it stays in Usable (WCAG 1.1.1 first).

## 7. Open questions for the owner

1. **Musts below the bar.** `form-labels`, `keyboard`, `viewport` and `html-lang` don't reach 5 confirmed not-met labels
   with zero false ones yet. The model says such an item stays out of the release or ships as `manual`. Keep them
   `must` in the pack and out of v1 until a person labels the corpus, or ship them as `should` for v1?
2. **Cookie banners count.** bazos.sk's and martinus.sk's contrast failures are in their consent banners (Cookiebot and
   a cookie-consent script). I counted them: a visitor sees the banner first. The recipes say to hand off to the
   vendor's settings. Agree?
3. **`label-content-name-mismatch`** fails gov.uk and bbc.co.uk in `markup`. It is WCAG 2.5.3, but noisy. Keep it in
   `markup` (should), move it to its own `nice` item, or leave it to a person?
4. **3.2.4, 3.3.4, 3.3.7** (consistent identification, error prevention, redundant entry) are in no `manual:` list yet:
   they need the journey kind (Converts). Add them to `form-labels`' list now, or wait for Converts?
5. **The `manual` fixtures.** Each item's tests assert its `manual:` list. The fixture that shows a met result carrying
   "needs a manual review" in a report needs the engine's `manual` overlay (row 3); I'll add it when that lands.
6. **lidl.sk's "…" breadcrumb**: is a link whose only name is CSS-generated content named? (Decides one disputed label.)
7. **The labels.** Every label in section 3 is mine. Who confirms them, and should the 46 sites seed `precision/corpus.yml`?

## 8. Artifacts

- Commits on `claude/review-usable-dbac1e`: the split and the new items; `fix(sdk)` for the language detector;
  three `fix(packs)` for keyboard, viewport and reflow; this file.
- Engine needs, short, for the engine session: the shared notes folder, `usable-engine-needs.md`.
- The run's raw results and node reads stayed in the worktree's ignored `tmp/` and were deleted after this write-up.
