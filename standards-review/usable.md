# Usable: review of the checks (2026-12-12; the owner's decisions applied 2026-12-13)

Scope: the one pack of the Usable area, `accessibility` (version 6 → 7, then 8 with the owner's decisions). Before this review it had 7 items, one of them
`axe`, a single must over every axe-core rule. After it, 16 items:

| Group | Item | Severity | What it reads | Status |
|---|---|---|---|---|
| visual | `contrast` | must | axe `color-contrast`, `link-in-text-block`, 5 pages | new (from `axe`) |
| visual | `target-size` | should | axe `target-size`, 5 pages | new (from `axe`) |
| visual | `reflow` | should | a probe at 320 CSS px, 3 pages | new |
| names | `control-names` | must | axe name rules for buttons, links, custom controls, frames, 5 pages | new (from `axe`) |
| names | `image-alternatives` | should (must until v8) | axe text-alternative rules for images, SVG, image buttons, objects, areas, 5 pages | new (from `axe`) |
| names | `alt-text` | should | the crawl's `<img>` alt text: missing and junk | kept; now requires `image-alternatives` |
| forms | `form-labels` | should (must until v8) | axe `label`, `select-name`, 5 pages | new (from `axe`) |
| forms | `input-purpose` | should | axe `autocomplete-valid`, 5 pages | new (from `axe`) |
| markup | `markup` | should | axe ARIA, list, table, language-of-parts and inline-spacing rules, 5 pages | new (from `axe`); v3 leaves label-in-name to a person |
| media | `media` | should | axe `no-autoplay-audio`, `meta-refresh`, `blink`, `marquee`, 5 pages | new (from `axe`) |
| page | `html-lang` | should (must until v8) | the crawl's `<html lang>` against the language the page writes most; can't tell is an error | kept, v7 |
| page | `viewport` | should (must until v8) | the crawl's pages read again as a phone: device width, zoom allowed | kept, v4 (a script now) |
| interaction | `keyboard` | should (must until v8) | Tab through the home page's header and forms, visible focus (styles, then pixels), no trap | kept, v4 |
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
| 2.5.3 | A | Label in Name | manual | `markup` manual list: axe's `label-content-name-mismatch` fails names the ACT rule passes (decision 3); P11 |
| 2.5.4 | A | Motion Actuation | rejected | needs device motion; no site we scan is driven by shaking |
| 2.5.7 | AA | Dragging Movements | manual | `target-size` manual |
| 2.5.8 | AA | Target Size (Minimum) | partial | `target-size` (desktop layout); the phone layout in its manual list (engine need E6) |
| 3.1.1 | A | Language of Page | covered | `html-lang` (crawl: a real tag, and the page is mostly in it); axe's lang rules are left to it |
| 3.1.2 | AA | Language of Parts | partial | `markup` (`valid-lang`: tags are real); unmarked passages in `html-lang` manual |
| 3.2.1 | A | On Focus | manual | `focusable-content` manual; proposal P2 |
| 3.2.2 | A | On Input | manual | `focusable-content` manual |
| 3.2.3 | AA | Consistent Navigation | missing | proposal P7 |
| 3.2.4 | AA | Consistent Identification | manual | `form-labels` manual list: a person compares icons and labels across pages (decision 4) |
| 3.2.6 | A | Consistent Help | missing | proposal P7 |
| 3.3.1 | A | Error Identification | manual | `form-labels` manual; needs a form sent (the journey kind, Converts) |
| 3.3.2 | A | Labels or Instructions | partial | `form-labels` (a label exists); clarity in its manual list |
| 3.3.3 | AA | Error Suggestion | manual | `form-labels` manual |
| 3.3.4 | AA | Error Prevention (Legal, Financial, Data) | manual | `form-labels` manual list; a journey check later (decision 4) |
| 3.3.7 | A | Redundant Entry | manual | `form-labels` manual list; needs a multi-step form (decision 4) |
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
| `label-content-name-mismatch` | serious | 2.5.3 | left to a person (decision 3) |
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
precision (decision 1).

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

### After the owner's decisions (2026-12-13, branch `review/usable-decisions`)

| Item | Change | Kind | Version |
|---|---|---|---|
| `image-alternatives`, `form-labels`, `keyboard`, `viewport`, `html-lang` | `should` in v1, back to `must` when each has 5 confirmed met and 5 confirmed not-met labels with no false "not met" (section 3) | severity | same |
| `keyboard` | looks for a ring once the element is at rest: after a smooth scroll (orange.sk, telekom.sk) or a carousel's scripted slide. Looks at every stop the engine records, not 40 of 80 (alza.sk). Marks the focused element inside a web component, not its host (ikea.com). Counts a change inside the control's own box, such as an icon turning colour (ryanair.com). Leaves the page at the top with its header settled before the engine's Tab run (deque.com). Doesn't take a shortcut link parked beside the page, or a roving-tabindex group's other options, for header controls (martinus.sk). A stop the page rendered again after the probe looked at it is `error`, not "no visible focus" (lidl.sk). The cookie banner's own focus is on `manual:`. 9 new tests, each failing on v3 | fixed-false-positive | 3 → 4 |
| `html-lang` | judges the language a page uses most (WCAG 3.1.1, "the language which is used most"), weighing the declared language against every other the detector knows (bar its close neighbours), even when it wins the detector, and counting each language's own common words alike: passes when the declared language writes at least as many, fails at twice as many for another, and between the two is an `error`, never a pass. A short English passage on a Slovak page is 3.1.2, a person's | fixed-false-positive | 5 → 7 (the crawl change made it 6) |
| SDK | `languageWords(text, a, b)`: the occurrences of each language's common words the other lacks, the same evidence for both (an alphabet's letters were dropped after review: English has none of its own to weigh against Slovak's); `pngPixels(bytes)` reads a screenshot's pixels; `detectLanguage` unchanged | `feat(sdk)` | — |
| `markup` | `label-content-name-mismatch` left to a person; WCAG 2.5.3 on `manual:` (decision 3) | fixed-false-positive | 1 → 3 (the crawl change made it 2) |
| `contrast`, `control-names`, `image-alternatives`, `form-labels` | recipes: a failure inside the cookie banner counts and is fixed in the consent tool; hiding the banner from the checker is forbidden (decision 2) | editorial | same |
| `form-labels` | `manual:` adds WCAG 3.3.4, 3.3.7 and 3.2.4 (decision 4) | editorial | same |

The fixes follow the verifier's disagreements. The missed failures it found (heureka.sk contrast, sportisimo.sk
control names, nay.sk and sme.sk image alternatives, autobazar.eu form labels) needed no fix: the check fails each one
on 2026-12-13. My earlier second visit had met different content.

Sources: 12 new Understanding pages and EN 301 549 V3.2.1 locked with `standards sources --add --pack accessibility`.
`standards sources` reports MDN's `prefers-reduced-motion` page changed since it was locked (2026-12-06): it needs a
person to re-read it and run `--update`; I didn't accept it unread.

## 3. Precision on real sites (labels proposed 2026-12-12, checked 2026-12-12, check re-run 2026-12-13)

**How the labels were made.** I proposed every label on 2026-12-12 after a run on 46 public sites. Each "not met"
was re-read node by node: axe again with the full node HTML, plus Chrome's accessibility tree. The owner then had an
independent verifier re-check every named must label live on 2026-12-12. The verifier used its own headless Chromium
and axe-core 4.14.1 on each item's rules only, read each flagged node, compared screenshots per Tab stop, and fetched
pages with curl as a phone. Its verdicts are in the **Verifier** column:

- **confirmed met** and **confirmed not met**: the only labels that count toward the bar.
- **disagrees**: the verifier read the site differently; its reading is given.
- **needs a person**: neither of us could settle it.

The **Check now** column is the item as it stands after this branch's fixes, run on 2026-12-13 against the live site
(axe items: the home page and 4 sitemap pages; keyboard: 80 Tabs on the home page).

Two rules for counting:
- A met label the review counted but didn't name isn't confirmed and doesn't count. That covers image-alternatives'
  "30+", form-labels' "35+", html-lang's "30+" and viewport's "21 more on v2". Where today's run names such sites,
  they're listed as met proposals for a person to confirm.
- No label was upgraded to reach a count. A site the verifier read as "not met" after I had left it disputed counts
  as the verifier's reading, shown separately.

The bar: zero false "not met" on at least 5 confirmed met and 5 confirmed not-met labels.

### Summary

| Item | Confirmed met | Confirmed not met | Check now disagrees with a confirmed label | Bar | v1 severity |
|---|---|---|---|---|---|
| `contrast` | 19 | 11 (+ heureka.sk, the verifier's reading) | none | **reached** | must |
| `control-names` | 8 | 8 (+ sportisimo.sk, the verifier's reading) | none | **reached** | must |
| `image-alternatives` | 0 (30 met proposals, not confirmed) | 4 (+ nay.sk, sme.sk) | none | not reached: no confirmed met | should |
| `form-labels` | 0 (37 met proposals, not confirmed) | 3 (+ autobazar.eu) | none | not reached: no confirmed met, 4 not met | should |
| `keyboard` (v4) | 10 | 5 | none. After four reviews' fixes (decision 8), 8 of the 10 confirmed met pass, gov.uk included (its feedback buttons' yellow fill counts by colour); ikea.com and pravda.sk are `error` (stops the page rendered again or the probe had no time left to look at); all 5 not met fail; none came out `manual`. Each visit 33–58 s | not reached | should |
| `viewport` (v6) | 5 | 2 | none (nehnutelnosti.sk: below) | not reached: 2 not met | should |
| `html-lang` (v7) | 1 (europcar.sk, for 3.1.1) | 1 (cas.sk) | none: v5 failed europcar.sk; v7 gives it `error` (can't tell), not a pass | not reached | should |

### `contrast` (WCAG 1.4.3, 1.4.1)

| Site | Proposed | Verifier | Check now |
|---|---|---|---|
| gov.uk, a11yproject.com, webaim.org, nhs.uk, design-system.service.gov.uk, deque.com, developer.mozilla.org, dm.sk, ikea.com/sk, gov.ie, aktuality.sk, cas.sk, kaufland.sk, nehnutelnosti.sk, posta.sk, profesia.sk, telekom.sk, topky.sk | met | confirmed met (home page) | met, each |
| bbc.co.uk | met | confirmed met (the consent frame not scanned) | met |
| w3.org/WAI | met | needs a person (403 to a headless browser) | not run (403) |
| alza.sk | not met | confirmed not met ("Kúpiť za 11,90 €" white on `#ff7900`, 2.62) | not met (×6 on /, more on 2 pages) |
| bazos.sk | not met | confirmed not met (white on `#ff6600`, 2.93, in the banner and the search bar) | not met (×3) |
| datart.sk, nay.sk | not met | confirmed not met (`#2bae1a` on `#eff2f8`, 2.61) | not met |
| lidl.sk | not met | confirmed not met (4.43, marginal) | not met (×2) |
| martinus.sk | not met | confirmed not met (`#e8b180` on `#d16200`, 2.02) | not met (×61 on /) |
| orange.sk | not met | confirmed not met (white on `#f16e00`, 3.01) | not met |
| pravda.sk | not met | confirmed not met (white on `#23ad5c`, 2.91) | not met |
| ryanair.com | not met | confirmed not met, **only in its cookie banner** (`link-in-text-block`); counts (decision 2) | not met (`link-in-text-block` ×2 on each page) |
| slovensko.sk | not met | confirmed not met (4.45; banner links) | not met |
| zssk.sk | not met | confirmed not met (large numbers `#ff671f` on `#f8f8fa`, 2.74) | not met (×27 on /) |
| heureka.sk | disputed (not reproduced) | disagrees: not met ("100 %" `#0084e0` on white, 3.9) | not met (×57 on /): the check was right; my second visit had missed it |
| sme.sk | disputed | needs a person: all 4 nodes are in the Funding Choices banner, axe reads their background as `#666666`, likely the overlay | not met (×4 on /) |
| zara.com | 403 (E3) | needs a person | not run |

Failing but unlabelled: europcar.sk, 4ka.sk, modrykonik.sk, pelikan.sk (verifier); the check fails 4ka.sk, modrykonik.sk
and pelikan.sk too.

### `control-names` (WCAG 4.1.2, 2.4.4)

| Site | Proposed | Verifier | Check now |
|---|---|---|---|
| gov.uk, nhs.uk, design-system.service.gov.uk, webaim.org, slsp.sk, tatrabanka.sk, posta.sk, ticketportal.sk | met | confirmed met | met, each |
| 9 more met, not named | met | not confirmed | not counted |
| bazos.sk | not met | confirmed not met (an empty `<a href="#">` of the consent tool, 0×0) | not met (`link-name` ×1) |
| pravda.sk | not met | confirmed not met (`a.logo_link`, a slider button) | not met |
| nay.sk | not met | confirmed not met (/predajne: the mapy.cz logo link) | not met |
| martinus.sk | not met | confirmed not met (the B Corp link) | not met |
| nehnutelnosti.sk | not met | confirmed not met (60 listing links) | not met |
| slovensko.sk | not met | confirmed not met (`a#linkTop`) | not met |
| aktuality.sk | not met | confirmed not met (26 "premium" links, an untitled iframe) | not met |
| profesia.sk | not met | confirmed not met (the next-page link) | not met |
| 4ka.sk, modrykonik.sk | not met | needs a person (not reproduced on the pages it tried) | not met: 4ka.sk `button-name` on /o-spolocnosti/o-nas/, `link-name` ×2 on /tv/; modrykonik.sk `button-name` on /forum/ |
| ryanair.com, o2.sk, pelikan.sk | not met | needs a person (not reproduced) | not met: ryanair.com `link-name` on /at/de/… route pages; o2.sk `frame-title` on /ponuka/mobilne-sluzby/zmena-volacieho-programu; pelikan.sk `frame-title` on /sk/pobyt/bali-nusa-dua-beach |
| sportisimo.sk | disputed (not reproduced) | disagrees: not met (23 promo `a.ban_link`, 2 buttons) | not met (`button-name` ×3, `link-name` ×12 on /): the check was right |
| lidl.sk | disputed | needs a person: "…" is a name under 4.1.2 (decision 6); 2.4.4 is a judgement | not met (`link-name` on 2 product pages) |
| zara.com | 403 | needs a person | not run |

### `image-alternatives` (WCAG 1.1.1)

| Site | Proposed | Verifier | Check now |
|---|---|---|---|
| lidl.sk | not met | confirmed not met (footer `img` with no alt) | not met |
| pelikan.sk | not met | confirmed not met (8 offer photos) | not met (×8 on /sk) |
| o2.sk | not met | confirmed not met (`<img>` with no alt, `role="img"` icons) | not met |
| dm.sk | not met | confirmed not met (3 header `svg role="img"`) | not met (`svg-img-alt` ×3) |
| 4ka.sk, aktuality.sk, pravda.sk, ryanair.com | not met | needs a person (not reproduced on the pages it tried) | not met: 4ka.sk `image-alt` ×17 on /tv/; aktuality.sk and pravda.sk one article each; ryanair.com `svg-img-alt` ×8 on /at/de/… |
| nay.sk | disputed | disagrees: not met (the mapy.cz logo) | not met (/prislusenstvo-k-ipadu): the check was right; the failing page depends on the sample |
| sme.sk | disputed | disagrees: not met (8 thumbnails) | not met (×8 on /): the check was right |
| zara.com | 403 | needs a person | not run |
| **met proposals, for a person to confirm** (the check passes them today) | — | not checked | sportisimo.sk, autobazar.eu, gov.uk, a11yproject.com, webaim.org, nhs.uk, design-system.service.gov.uk, deque.com, developer.mozilla.org, ikea.com/sk, gov.ie, cas.sk, kaufland.sk, nehnutelnosti.sk, posta.sk, profesia.sk, telekom.sk, topky.sk, bbc.co.uk, alza.sk, bazos.sk, datart.sk, martinus.sk, orange.sk, slovensko.sk, zssk.sk, slsp.sk, tatrabanka.sk, ticketportal.sk, modrykonik.sk |

### `form-labels` (WCAG 4.1.2, 1.3.1, 3.3.2)

| Site | Proposed | Verifier | Check now |
|---|---|---|---|
| martinus.sk | not met | confirmed not met (5 rating radios) | not met (`label` ×5 on a product page) |
| nay.sk | not met | confirmed not met (`select#store-filter-region`) | not met (`label`, `select-name` on 2 pages) |
| slovensko.sk | not met | confirmed not met (the search input) | not met |
| autobazar.eu | disputed (connection reset) | disagrees: not met (3 selects) | not met (`select-name` ×3 on /): the check was right |
| zara.com | 403 | needs a person | not run |
| **met proposals, for a person to confirm** | — | not checked | heureka.sk, sportisimo.sk, sme.sk, gov.uk, a11yproject.com, webaim.org, nhs.uk, design-system.service.gov.uk, deque.com, developer.mozilla.org, dm.sk, ikea.com/sk, gov.ie, aktuality.sk, cas.sk, kaufland.sk, nehnutelnosti.sk, posta.sk, profesia.sk, telekom.sk, topky.sk, bbc.co.uk, alza.sk, bazos.sk, datart.sk, lidl.sk, orange.sk, pravda.sk, ryanair.com, zssk.sk, slsp.sk, tatrabanka.sk, ticketportal.sk, pelikan.sk, o2.sk, 4ka.sk, modrykonik.sk |

### `keyboard` (WCAG 2.1.1, 2.1.2, 2.4.7)

| Site | Proposed | Verifier | Check now (v4) |
|---|---|---|---|
| cas.sk | not met | confirmed not met (the skip link stays at x=-9999) | not met (the same). One run in three gave `error`: the page was still shifting, so the stop never came to rest to be judged |
| topky.sk | not met | confirmed not met (the closed off-canvas menu's links) | not met (the same) |
| datart.sk, nay.sk | not met | confirmed not met (the notice dialog's links; the banner "×", the search button) | not met (the same stops) |
| slovensko.sk | not met | confirmed not met (13 of 14 stops) | not met |
| alza.sk | not met | disagrees: met (14 of 14 stops) | **met**: v3 failed it, as it looked at rings mid-scroll and on only 40 of 80 stops |
| heureka.sk | not met | disagrees: met (14 of 14) | not met: the logo link `a.l-header__logo-container`; its focused and blurred screenshots are identical. **Needs a person** |
| orange.sk | not met | disagrees: met (14 of 14) | not met: the carousel's tab links ("Samsung Galaxy A57"…), stops 28–32, beyond the 14 the verifier sampled; identical focused and blurred screenshots. **Needs a person** |
| telekom.sk | not met | disagrees: met (14 of 14) | not met: the header's menu buttons ("Vianoce", a second Tab stop under each link); identical full-width screenshots focused and blurred. **Needs a person** |
| martinus.sk | not met ("never reach") | disagrees: met (navigation and a field reached) | the "never reach" is fixed (shortcut links parked at x=-1974 and a roving-tabindex theme switch were taken for targets); still not met: Tab lands on banner-carousel slides at x=-1477 and -857, still off screen 1.2 s later. **Needs a person** |
| lidl.sk | not met | disagrees: met (14 of 14) | **error**: stops in blocks the page renders again, or that the probe had no time left to look at, couldn't be judged. Under the first review's 3:1 floor it failed on its tiles' blue ring over a red image; the ΔE floor (decision 8) counts that ring. **Needs a person** |
| europcar.sk | not met | needs a person (the "Auto" tab) | not met: two selects |
| sme.sk | not met | needs a person (only in the Funding Choices dialog) | not met: the search input and the menu toggle |
| kaufland.sk | not met ("never reach") | needs a person | not met: a promo popup opened during the run and held Tab between its link and its close button |
| deque.com, dm.sk, nhs.uk, webaim.org, posta.sk, bazos.sk | met | confirmed met | met, each |
| pravda.sk | met | confirmed met | met on earlier runs; **error** on the last: 3 stops in a block the page rendered again, or past the probe's time |
| gov.uk | met | confirmed met (14 of 14 sampled stops) | met: its 3 feedback buttons turn from a grey-bordered outline to a yellow fill with a thicker bottom bar, which counts as a whole-control fill by colour (decision 8). The lightness-only floor of the third review failed them |
| ikea.com/sk | met | confirmed met | **error**: 17 stops the probe couldn't judge (rendered again, or past its time) |
| ryanair.com | met | confirmed met | **met**: v3 failed its market switcher, whose chevron turns yellow on focus, a change inside the control |
| design-system.service.gov.uk, a11yproject.com, profesia.sk | met | needs a person (probably met) | met |
| bbc.co.uk, aktuality.sk, nehnutelnosti.sk | met | needs a person (focus stayed in a consent frame) | not re-run |
| w3.org/WAI | met | needs a person (403) | not run |

### `viewport` (WCAG 1.4.4)

| Site | Proposed | Verifier | Check now (v6) |
|---|---|---|---|
| webaim.org, gov.uk, nhs.uk, bbc.co.uk, bazos.sk | met | confirmed met | met (14 to 20 pages read as a phone) |
| ryanair.com | not met | confirmed not met (`user-scalable=no` on a route page) | not met (the same on several route pages) |
| slovensko.sk | not met | confirmed not met (`maximum-scale=1.0, user-scalable=no`) | not met |
| nehnutelnosti.sk | not met | disagrees: met (10 pages, all `maximum-scale=5`) | not met, on a page the verifier didn't read: /ocenovanie-nehnutelnosti serves a phone `maximum-scale=1.0, user-scalable=0` (curl with the check's Android UA, 2026-12-13). The check is right on that page. **Needs a person** to settle the label |

### `html-lang` (WCAG 3.1.1)

| Site | Proposed | Verifier | Check now (v7) |
|---|---|---|---|
| europcar.sk | not met | disagrees: met for 3.1.1 (Slovak navigation, heading and copy; a ~260-word English SEO block is 3.1.2) | **error**: v5 failed /partners/local-partners and /fleetguide on that block. v7 counts each language's own common words alike: 38 English against 34 and 35 Slovak, so it can't tell which the page uses most. A draft that also counted Slovak letters passed it; review rejected that as weighted toward Slovak |
| cas.sk | in the unnamed "30+ met"? | confirmed not met (`<html id="root-html">`, no lang) | not met (no `<html lang>` on 14 of 14 pages). No met label named cas.sk, so none needs correcting; it is now a confirmed not met |

### Labels that need a person

- **contrast:** w3.org/WAI and zara.com (403), sme.sk (banner background).
- **control-names:** 4ka.sk, modrykonik.sk, ryanair.com, o2.sk and pelikan.sk (the check names the failing node's page
  for each); lidl.sk ("…" and WCAG 2.4.4); zara.com; and the 9 unnamed met labels.
- **image-alternatives:** 4ka.sk, aktuality.sk, pravda.sk, ryanair.com, zara.com, and the 30 met proposals.
- **form-labels:** zara.com and the 37 met proposals.
- **keyboard:** lidl.sk; heureka.sk, orange.sk, telekom.sk and martinus.sk. On each, the check and the verifier looked at
  different stops: screenshots of the stops the check names show no focus. Also europcar.sk, sme.sk, kaufland.sk,
  design-system.service.gov.uk, a11yproject.com, profesia.sk, bbc.co.uk, aktuality.sk, nehnutelnosti.sk and
  w3.org/WAI. And a re-verification of v4 on every keyboard label.
- **viewport:** nehnutelnosti.sk (/ocenovanie-nehnutelnosti).

### Shoulds (no bar; for the record)

| Item | Not met | Notes |
|---|---|---|
| `reflow` | bazos.sk (57 px), pravda.sk (a 468 px ad), slovensko.sk (590 px), sme.sk (5 px), ryanair.com (6 px), a11yproject.com (text cut off under `overflow-x: hidden`) | the 5–6 px cases are real but slight |
| `target-size` | developer.mozilla.org, bazos.sk, sme.sk, slovensko.sk, w3.org/WAI | desktop layout only (E6) |
| `markup` | gov.uk, bbc.co.uk, ikea, heureka, alza, ryanair, sme (v1) | most were `label-content-name-mismatch`, which v3 leaves to a person (decision 3) |
| `focusable-content`, `media`, `input-purpose` | none outside zara.com's 403 | — |

What the runs showed about the engine:
- A firewall's 403 or a sitemap page's 404 becomes "not met" on every browser and crawl item (E3).
- Pages that change between visits (ads, rotating promos, re-rendered blocks) are why a second visit "didn't reproduce"
  heureka.sk, sportisimo.sk, nay.sk, sme.sk and autobazar.eu. Each failed again on 2026-12-13 (E13).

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
- **E10. `Focus.shown` says nothing about why focus isn't seen.** It's false for an element off screen, 0×0, hidden or
  at `opacity: 0`. lidl.sk's product tiles are stretched links at opacity 0 over a card that draws the ring, and v3's
  evidence called them "off screen". Record the reason (`offscreen`, `transparent`, `empty`) so the evidence can say
  which; the pack now says "hidden or off screen".
- **E11. `tabThrough` presses Tab right after `scrollTo(0, 0)`.** A page whose scroll handler folds the header while
  scrolled (deque.com) hasn't brought it back yet, so the header's links are skipped. The keyboard probe now puts the
  page back at the top itself and waits for its controls to hold still. The engine should wait the same way after its
  own scroll, for every probe that scrolls.
- **E12. axe evidence doesn't say which nodes sit in the cookie banner.** "×4, in the consent banner" would send the
  fix to the consent tool's settings (decision 2) and let a label say so.
- **E13. A precision run should keep what it read.** heureka.sk, sportisimo.sk, nay.sk, sme.sk and autobazar.eu
  "didn't reproduce" on a second visit because their content changed between visits. A run that records each page's
  failing nodes (selector, HTML, ratio) with the verdict lets a verifier check a label against what the check saw.
  This belongs with the recorded corpus (row 9).
- **E14. The style comparison counts any change as focus.** `describeFocus` reports `changes: true` for any style that
  differs, a background a shade off included. The keyboard probe now judges styles and pixels by one floor, a lightness
  change of 15 (CIE L*, decision 8), and no longer relies on the engine's flag. The engine's snapshot should apply the
  same floor, so other items reading `changes` get it too.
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
- **P11. `label-in-name`** (should): WCAG 2.5.3 by the ACT label-in-name algorithm: visible inner text against the
  accessible name, word tokens in order, punctuation and bracketed text ignored. It replaces axe's
  `label-content-name-mismatch`, which fails names the ACT rule passes (decision 3).
- **P10. `headings` and `landmarks`** (should, practice with the axe and Lighthouse docs as references): one `h1`,
  headings in order, no empty heading, content inside landmarks. Needs E2.

## 6. Items that belong elsewhere, and overlaps

- `legal-eu/accessibility-statement` (Lawful) is the EAA's legal duty (Annex V, the statement); this pack checks what a
  statement would claim. Not duplicated.
- `seo/titles` (Found) answers WCAG 2.4.2 Page Titled; `document-title` is left to it. If Found ever loosens it below
  "every page has a non-empty title", 2.4.2 needs an item here.
- `seo/one-h1` (Found) overlaps P10's headings: when P10 is built, one of them should imply the other.
- `alt-text` keeps its `seo` tag: alt text is image search's input too; it stays in Usable (WCAG 1.1.1 first).

## 7. Decisions (the owner's, 2026-12-12; applied 2026-12-13)

Rule for each: the answer the cited source supports; where it is silent, the one that never passes what the check
couldn't measure.

1. **Musts below the bar ship as `should` in v1.** A must needs zero false "not met" on at least 5 confirmed met and 5
   confirmed not-met labels. `image-alternatives`, `form-labels`, `keyboard`, `viewport` and `html-lang` don't have
   them (section 3), so v1 ships them as `should`. The changelog records this as a `severity` change: "back to must when it has the labels".
   `contrast` and `control-names` reach the bar and stay `must`.
2. **A failure inside a cookie banner counts.** WCAG 2.2 conformance requirement 2, *Full pages*: conformance is for
   the full page only, and can't be claimed if part of it is excluded. A banner shown on the page is part of it while it
   shows. So ryanair.com's `link-in-text-block` failure, which is only in its banner, is a real "not met". The checks are
   consistent with this. The axe items read the page with the banner open, as before. Their recipes now say a banner
   failure counts and is fixed in the consent tool's settings or template; hiding the banner from the checker is a
   forbidden shortcut. `keyboard` closes the banner so Tab can reach the page, so it can't also judge the banner's own
   focus. That is now on its `manual:` list, never silently passed. Engine need E12 asks for axe evidence to say which
   nodes sit in the banner.
3. **`label-content-name-mismatch` doesn't match WCAG 2.5.3 well enough to be evidence, so it moves out of `markup`.**
   The criterion reads: "For user interface components with labels that include text or images of text, the name
   contains the text that is presented visually." axe-core 4.14.1's rule isn't experimental. It implements W3C ACT
   rule 2ee8b8, "Visible label is part of accessible name". That rule's label-in-name algorithm compares words in
   order, as a contiguous run, and ignores punctuation between them. bbc.co.uk's audio links are named
   "Audio: Global News Podcast - Are planned festive ceasefires…" around the visible "Global News Podcast" and title.
   That passes the ACT rule, but axe fails it: the headings sit beside a photo whose alt repeats them. gov.uk showed no
   node on 2026-12-13. A failure of axe's rule is therefore no evidence of a 2.5.3 failure. `markup` v3 no longer
   runs it: it is left to review in `axe-rules.test.ts`, and 2.5.3 is on `markup`'s `manual:` list. A label-in-name
   check that follows the ACT algorithm is proposal P11. A test with BBC's markup fails before and passes after.
4. **WCAG 3.2.4, 3.3.4 and 3.3.7 go on `form-labels`' `manual:` list now.** WCAG counts them toward conformance, and
   the automated items don't check them. Listing them means a met result never implies them. A journey check can take
   them on later (Converts).
5. **The `manual` fixtures.** Each item's tests assert its `manual:` list. The report overlay that shows the list on a
   met result is the engine's (row 3); its fixture comes with it. Nothing more to decide here.
6. **lidl.sk's "…" breadcrumb link has a name under 4.1.2.** Accessible Name and Description Computation 1.2
   (step 2F.ii) includes CSS generated content, and Chrome names the link "…". Whether "…" tells the link's purpose is
   WCAG 2.4.4, which needs a person. Lidl's control-names label stays with a person; it's not counted.
7. **Who confirms labels: an independent verifier, then a person.** The owner settled this. A verifier re-checks every
   proposed label live. Its "confirmed met" and "confirmed not met" are the labels that count. What it couldn't settle
   goes to a person, listed in section 3. **The corpus:** the recorded corpus (row 9) doesn't exist yet. When it lands,
   seed it with the confirmed labels in section 3 only, one entry per site, item and page. The labels a person still
   has to settle wait for that person. The 46 sites are a starting list, not labels.

8. **What counts as a visible change of focus (after three reviews, 2026-12-13).** WCAG 2.4.7 asks for a visible
   focus indicator and sets no measure. So the measure is practice, and the keyboard item's basis now says so: a
   `practice` beside its WCAG sources, with this reasoning (a new, additive schema field, `basis.practice`).
   - **3:1 luminance (2.4.13, AAA) was too strict.** Applied to every stop, it failed confirmed-met nhs.uk, whose pale
     blue search button turns yellow with a dark bar (1.1:1), and GOV.UK's yellow focus (1.1:1 on white).
   - **CIE76 ΔE 15 was too loose.** It overweights saturated light colours: a `#ffff00` ring on white is ΔE 97 at
     1.07:1, and `#ffeb3b` is ΔE 82; both passed yet are nearly invisible.
   - **The floor is CIE lightness, L\*, moving by 15 or more.** Lightness is what luminance contrast measures, held at a
     lower bar for 2.4.7. The values, from the evidence:

     | Change | ΔL\* | Result |
     |---|---|---|
     | `#ffff00` ring on white | 2.9 | fails |
     | `#f2f2f2` ring on white | 4.5 | fails |
     | `#ffeb3b` ring on white | 7.9 | fails |
     | a translucent black outline, `rgba(0,0,0,.15)` over white | 12.3 | fails |
     | ryanair.com's white chevron turning yellow (colour read from a screenshot) | about 18 | passes |
     | nhs.uk's dark bar on its blue header, and its button text | 23.5 | passes |
     | a `#1a5fb4` ring on white | 59.3 | passes |
     | GOV.UK's black bar on white | 96.7 | passes |

     A blue ring on red (lidl.sk's tiles, ΔL\* 0.6) fails.
   - **The same floor for pixels and styles.** A pixel counts when its lightness moves that far. A style counts when a
     colour it draws does, and only while the element is in view. That means an outline or shadow against what is
     behind it; a border, background or text colour against its unfocused value; an added underline against the
     background. It is checked on the element, its parent and its first child.
   - **What colours are measured against.** Colours are composited over what is behind them, so a translucent colour
     counts as the shade it paints. Over a background image anywhere behind the element, the styles aren't trusted
     and only the pixels decide.
   - **A whole-control fill counts by its colour (fourth review).** GOV.UK's feedback buttons turn from a grey-bordered
     outline to a yellow fill, about 10 in lightness over their pale panel, and their bottom bar thickens from 3 to
     5 px. Anyone sighted sees it, and Understanding 2.4.7 accepts a background change. So a change over most of the
     control's inside (half its area or more), or a bar along one whole side with a fill inside, counts when its colour
     moves by CIEDE2000 10 or more. Thin rings and lines keep the lightness floor, so yellow rings on white still don't
     pass. A red button turning blue at the same lightness passes as a fill.
   - **Borderline goes to a person.** A stop where an eye can tell something changed (CIEDE2000 1 or more on 4 pixels)
     but no floor is reached gets `manual`, with the largest lightness and colour change. It is never a pass or a
     fail. That covers a yellow ring on white, a `#f2f2f2` ring (CIEDE2000 3, above what an eye can just tell, so not a
     confident fail), a translucent grey, a badge or a menu that isn't a ring. Only a stop where nothing noticeable
     changes fails.
   - **A ring.** On 3 sides of a band reaching 24 px out from the element (fewer where the viewport cuts a side off
     outside, never under 2), the change must run along the side. It must span as many columns (top and bottom) or
     rows (left and right) as the side's straight, visible run, at least half the side and never under 4 px. A round
     control has no straight run but still needs half its side. A badge at a corner or a tooltip below is no ring.
   - **Inside the control,** a change counts when it covers as many pixels as a line across the shorter side.
   - **The verdict.** A stop that neither pixels nor styles show is "no visible focus" if the probe looked at its
     pixels, and `error` if it didn't.

9. **The probe's time (after review).** The visit is cut off at 90 s. The probe looks for rings for at most 45 s,
   waiting up to 1 s per stop for it to come to rest. A stop it couldn't judge is `error`, never a pass or a fail.
   That covers a stop still moving after that second, one whose blurred shots don't hold still, and one left when
   time runs out. On 21 real home pages the whole item took 33 to 58 s.

## 8. Artifacts

- Commits on `claude/review-usable-dbac1e` (merged): the split and the new items; `fix(sdk)` for the language detector;
  three `fix(packs)` for keyboard, viewport and reflow; this file.
- Commits on `review/usable-decisions`: `feat(sdk)` `languageWords`, `pngPixels`; `fix(packs)` html-lang v7, keyboard v4, markup v3; after review, the item versions, html-lang's symmetric count, keyboard's contrast floor and time budget;
  `fix(packs)` accessibility v8 (severities, cookie banners, form-labels' manual list); this file; the web catalog.
- Engine needs, short, for the engine session: the shared notes folder, `usable-engine-needs.md` (E10–E13 added).
- The runs' raw results stayed in the worktree's ignored `tmp/` and were deleted after this write-up. The verifier's
  labels: its scratchpad file `labels/usable.md` (2026-12-12), summarised per site in section 3.
