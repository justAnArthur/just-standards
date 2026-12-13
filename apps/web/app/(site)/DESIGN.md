<!-- The rule book for the public pages in this folder (apps/web/app/(site)), carried over from the design branch `design/site`
     (design-variants/final). File paths below name the design sources; here the parts are JSX in _ui/, the scripts typed
     modules in _client/, the stylesheets in _styles/ (imported in layout.tsx in the same cascade order), the fonts in
     _fonts/ (next/font/local), and the data real scans in _data/ (scripts/site-data.ts). The signed-in app (§13) is not
     built here yet. -->

# just-standards: website design system

The rules a designer or coding agent follows to build any new page. The source of truth is the code in `design-variants/final/src/`; where this file and the code disagree, fix one of them in the same change. `STUDY.md` is the reference study (its colours are out of date: the forest theme below replaced them).

## 1. Concept

- **Backbone: andreas.vision.** An opening animation where words arrive on squares, a scroll transition where the cloud collapses into one square that sits in the next headline, a field of pixel squares as the visual vocabulary, case-study style detail pages (our result page).
- **Our twist: the squares are checks.** Every square has a state (met, not met, needs a manual review, couldn't measure). The cloud, the footer mark, the globe, the score grid and the page-to-page cover are all fields of check squares.
- **Content sections: stylemoth style.** Eyebrow pill, two-line serif title, one grey panel that holds white cards separated by hairlines.
- **Never copy** a reference's code, assets, text or exact look. We rebuild ideas with our own code, copy and tokens.

## 2. Voice

| Do | Don't |
|---|---|
| "Evidence, never compliant." Dated evidence against a cited source. | "compliant", "certified", "guaranteed", badges, seals |
| Plain sentences. The claim is the heading ("Free to scan. €9 a site to watch.") | Slogans, hype, exclamation marks |
| Say what a number is and how it is counted | A bare score |
| Say "needs a manual review" where a law needs a person | Pretend a tool can prove compliance |
| Talk about areas (Lawful, Found, Fast, Safe, Usable, Trustworthy) | State how many checks the standard has, anywhere |

**The score** is 0 to 100, weighted by severity: must 3, should 2, other 1. Manual, couldn't-measure and not-applicable checks are excluded. Every place that shows a score shows how it is counted (the "How is this counted" disclosure in `parts/result-body.html`, the formula in `.rs-formula`). Sample data is invented (no real companies in the leaderboard) and says so.

## 3. Colour: the forest theme

Defined once in `src/css/base.css`. `:root[data-theme="light"|"dark"]` is set before first paint by the inline script in every page `<head>` (reads `localStorage['jsa-theme']`, falls back to `prefers-color-scheme`). `src/js/theme.js` handles the Light / Dark / Auto switch in the footer (`[data-theme-switch]`; hidden without JS) and fires `schemechange` on `document`.

**Rule: tokens only.** No hex, `rgb()` or named colour in a component. Use `var(--token)`, `color-mix(in srgb, var(--x) N%, transparent)` for tints, and `rgb(var(--shadow-rgb) / a)` for shadows. Canvases read tokens through `tokens('ink', 'met', ...)` from `theme.js` (or `getComputedStyle`) and redraw on `schemechange`. Native controls follow via `color-scheme`.

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--bg` | #f5f7f4 | #0c120e | page |
| `--panel` | #eaeee8 | #121a14 | the one grey panel per section, eyebrow pill, quiet fills |
| `--card` | #ffffff | #18211a | white cards inside a panel, inputs, nav pill |
| `--tint` | #f9fbf8 | #1c261e | hover rows, quiet strips (founding offer) |
| `--line` | #dde3da | #26312a | every hairline |
| `--ink` | #0f1a12 | #eef3ee | text, ink buttons, focus rings |
| `--ink-2` | #3c4a3f | #b3bfb5 | body secondary |
| `--ink-3` | #5a685c | #8b978d | grey labels, captions (AA on `--bg` and `--panel`) |
| `--ink-hover` / `--ink-press` | #243026 / #000 | #dbe3dc / #c8d1ca | ink button states |
| `--on-ink` | #fff | #0c120e | text on ink |
| `--accent` | #067647 | #2fbf71 | the main action; same as `--met` |
| `--accent-hover` / `--accent-press` | #075e39 / #064e30 | #4ccd86 / #7fe0a9 | primary button states |
| `--on-accent` | #fff | #0c120e | text on accent |
| `--not-met` | #d4380d | #ff5a3c | fill for a not-met square, error bar |
| `--not-met-ink` / `--not-met-press` | #bf310a / #a82b08 | #ff7a5f / #ff9a82 | red used as text (AA) |
| `--met`, `--manual`, `--cant`, `--faint` | #067647, #0f1a12, #8d988f, #d9dfd6 | #2fbf71, #eef3ee, #66756a, #212c24 | check-state colours, below |
| `--dark`, `--dark-chip`, `--dark-2`, `--on-dark` | #0f1a12, #1c2a20, #a3afa5, #fff | #060a07, #121a14, #a3afa5, #eef3ee | the dark band (globe, score tile, closing panel); stays dark in both themes |
| `--globe-sphere`, `--globe-edge`, `--globe-land` | forest greys | forest greys | globe canvas only |
| `--shadow-rgb` | 15 26 18 | 0 0 0 | shadow colour channels |

**Check states** (class `.sq-<state>` in `base.css`, same colours in every canvas):

| State | Look | Token |
|---|---|---|
| met | solid green | `--met` |
| not met | solid red | `--not-met` |
| needs a manual review | solid ink | `--manual` |
| couldn't measure | 1.5px outline only, no fill | `--cant` |
| not yet read / unlit | invisible, or a faint outline | `--faint` |

**Use of colour.** Green (`--accent`) is the main action and "met", nothing else. Red is only for "not met" and errors. Everything else is ink on the forest greys. Never colour text green to mean "good".

## 4. Type

Self-hosted, subset, `font-display: swap`, preloaded in each page head (`fonts/instrument-serif.woff2`, `-italic`, `inter-var.woff2`).

| Role | Font | Sizes in use |
|---|---|---|
| Display: titles, big numbers, headlines, card titles | Instrument Serif 400 (`--serif`) | hero `clamp(48px, 8.4vw, 124px)/0.98`, -0.025em (phone `clamp(40px,12vw,64px)`); closing `clamp(56px, 9vw, 140px)`; section title `clamp(38px, 4.6vw, 64px)/1.02`, -0.02em; result title the same; waitlist title `clamp(56px,7vw,104px)` (46px phone); score `clamp(96px,11vw,148px)`; must-have count `clamp(64px,7vw,96px)`; card h3 28-32px; price 56px (48 phone); FAQ question 22px (20 phone); table row head 22px (17-20 phone) |
| UI and body | Inter (`--sans`), `cv11` `ss01`, 16px/1.5 | lede 18px (16 phone); body 15; table and list 14; labels and captions 12-13; buttons 15 (sm 14); tags 11.5-12 |
| Code | `ui-monospace, 'SF Mono', Menlo` | 12-13px, only for evidence and formulas |

- Labels are **sentence case, grey (`--ink-3`), no uppercase, no tracking**. Hierarchy comes from size and the serif, not from weight (500 for UI emphasis, 600 only for the wordmark).
- Big numbers use `font-variant-numeric: tabular-nums` and negative tracking (-0.02 to -0.04em). Titles use `text-wrap: balance`.
- Never set the serif below ~19px.

## 5. Squares: the core motif

A square is a check. Always a true square (equal width and height, no radius), drawn on a grid with a gap of 1.5 to 4px.

| Where | Size and gap | File |
|---|---|---|
| Hero cloud (canvas) | cell 36px ≥1100, 30px ≥720, 22px below; gap 2px (1.5 on phone); drawn square = cell - gap | `js/hero.js` |
| Page cover (canvas) | cell 36 / 30 / 24; gap 2 | `js/transition.js` |
| Footer mark (canvas, check glyph) | 8 rows; target cell 30px (22px under 640 wide), gap 2; cell stretched so columns fill the width | `js/footer.js`, static SVG in `parts/footer.html` without JS |
| Globe (canvas, drag/hover) | land cells `data.step`, doubled on phones; one lit square per scored site | `js/globe.js` |
| Globe band edges (SVG, `pixelEdge()` in `scripts/render.ts`) | `--cell` 16px (12 phone), 7 rows; touching squares, a hair of overlap | `css/globe.css` |
| Skyline bands (panel bottoms) | `--cell` 24px (16 phone) on the waitlist panel, `--bc` 20/16px on the result end panel; squares touch | `css/waitlist.css`, `css/result.css` |
| Result score grid | 10 columns, gap 4px, `aspect-ratio: 1`; lit = `--on-dark`, unlit = 14% tint | `.rs-score-grid` |
| Must-have squares | 14px, gap 4px, `--not-met` | `.rs-must-sq` |
| Waitlist check | 13×8 grid, `--fs` 30px (22 on success on phone), gap 2px | `.wl-squares`, `js/waitlist.js` |
| Inline marks | 6-14px (`.sq` is 10px; `.fill .sq` 14px gap 3px; `.tr-lamps` 6px gap 3px; `.eyebrow i` 6px) | `base.css`, `sections.css` |

**How a check is drawn** (footer mark, waitlist): a glyph is a small bitmap; only its squares exist. The tick's squares are `--met`; around it sit scattered neighbours in the other states. In the footer they build in from the edges when scrolled into view, then idle with the odd re-check. In the waitlist the tick is drawn along its stroke as the form is answered, squares lighting in a scattered order (`--n` delay 25ms each), then a 1.025 settle.

**Rules**
- Unlit squares are hidden (opacity 0, or no element) or at most a faint outline (`--faint`). Never filled grey tiles.
- No giant filled blocks. A big area is a field of small squares, never one big rectangle.
- No random noise. Patterns come from a seeded hash (`hash(c, r)`, the LCG in `render.ts`) so every build and frame is the same; density follows a rule (edge falloff, a glyph, a state share).
- Bands that sit against a panel or the dark band keep the row against it solid, so no seam shows.
- Squares are not round. Dots and avatars in frames are squares too (`.rs-win-bar i`, `.fk-bar i`).
- **Motion**: pop in with `scale(0.4 to 1)` and opacity, staggered 25-40ms; a fix turns red to ink via a shrink (`@keyframes fixed`); idle drift is slow and sparse. Reduced motion: squares appear settled, no drift, no cover.

## 6. Layout and components

**Widths and spacing.** `--wide: 1120px` is the one content width (header pills, panels, footer, result stage share it). Section padding `140px 24px 0` (100px top on phones, 16px sides). Panel inner padding 8px, so cards sit 8px from the panel edge with 8-12px gaps. Radii: `--radius` 24px panels, 18px cards, 12px inputs and small cards, 28px bento tiles (24 phone), 999px pills and buttons. Shadows are rare: cards sit on hairlines (`inset 0 0 0 1px var(--line)`); only the nav pill, the main price card and screenshots lift.

**Section pattern** (`css/sections.css`; every section in `parts/*.html`):
```html
<section class="section" id="x" aria-labelledby="x-title" data-reveal>
  <span class="eyebrow"><i></i>Label</span>            <!-- pill: --panel, 6px square, 13px -->
  <h2 id="x-title" class="section-title">Line one.<br>Line two.</h2>   <!-- two lines, serif -->
  <p class="section-lede">One or two plain sentences.</p>             <!-- max 520px, --ink-2 -->
  <div class="panel panel-wide">  <!-- one grey panel -->
    white cards (.card-like: background var(--card), radius 18px), hairlines between
  </div>
  <p class="after-panel muted">Small print.</p>
</section>
```
`data-reveal` fades children up in sequence, only with JS and motion. Use `.eyebrow-dark` on `--dark`.

**Buttons** (`.btn`, 44px tall, pill, 15px/500)

| Variant | Use | Hover | Active |
|---|---|---|---|
| `.btn-primary` | the one main action per view; accent | `--accent-hover` | `--accent-press`, 1px down |
| `.btn-ink` | secondary strong, nav action | `--ink-hover` | `--ink-press` |
| `.btn-ghost` | tertiary; card + hairline | hairline to `--ink-3` | `--panel` fill |
| `.btn-sm` | 36px (40px under 720) | | |
| `.btn[data-done]` | confirmed state | | |

Focus: `:focus-visible` shows a 2px `--ink` outline, 3px offset (on dark: `--on-dark`). Disabled: `cursor: not-allowed` or `progress`, never just lower opacity alone. Busy: `aria-busy="true"` plus a spinner (waitlist submit). Under 400px a long label wraps inside the button. Text links: `.link` (underline 1px, 2px on hover, offset 4px).

**Forms.** Pattern in `parts/waitlist-main.html` and `css/waitlist.css`:
- Labels above fields (14px/500), optional marked by a grey "(optional)" `.wl-opt`; required fields say so. Inputs 48px (44 phone), 12px radius, hairline inset, `:hover` darker hairline, `:focus-visible` 2px ink outline.
- Chips (`.wl-chip`) are real radios inside a label; checked = 2px ink ring + `--tint`; min 36px (40 phone).
- The founding spot is one checkbox line (`.wl-check`, square 20px box, accent when checked). Highlighted state adds an accent hairline, never a coloured side border.
- Inline validation: error text in `.wl-error` (`role="alert"`, `tabindex="-1"`, `hidden` by default), input gets `aria-invalid="true"` (2px red ring) and `aria-describedby` pointing at the error id. Error text uses `--not-met-press`, with a red 8px square, never colour alone. A network problem uses `.wl-banner` (`role="alert"`). On submit the first invalid field is focused; focus is never moved otherwise.
- Without JS the form posts normally and `:target` (`.wl-done:target`) shows the success card.
- The scan field (`.scan` in the hero) is a pill: input + primary button; six `.tr-lamps` squares light as the address becomes valid; one fixed-height `.tr-line` below shows the resolved domain or the error.

**Tables.** `.ev-table` (comparison): white card on the panel, 14px, header row 12px grey on `--tint`, first column serif 22px, last column ("It's the better choice when") `.ev-better` ink 500; hairline rows, hover `--tint`. **On phones (≤720px) it shows two columns, the tool and where we differ** (columns 2 and 4 are `display: none`; they stay in the markup), `table-layout: fixed`, no scroller. Never a horizontally clipped scroller on a phone. Use a real `<table>` with `<caption class="sr-only">` and `scope`.

**Tabs** (`.areas-ex.is-tabs`, `js/areas.js`): vertical list left on ≥960; row scroller 721-960; **a 2×3 grid on phones** (all six in view), selected = 3px ink line. Roving tabindex, arrow keys, `role="tablist"`. Without JS each area is a card in a grid with its check list.

**Accordions** (`details/summary`, `.faq`, `.rs-disc`, `.rs-f`): native `details`, serif 20-22px summary, `+` drawn with two gradients rotating 45deg, chevron `.rs-chev`; open animates via `::details-content` and `interpolate-size`. Summary min height 44px, ink focus outline inset.

**Bento** (`.rs-bento`): 12 columns, 12px gap; tiles `.rs-tile` white, radius 28px; the score tile is `--dark`. Two columns under 1000px, then one-per-row where noted. Hero numbers in serif.

**Cards in panels.** Price: two cards (`.pr-card`, 5fr/7fr), Watch lifted by an ink-3 hairline; **founding is a discount strip on Watch** (`.pr-founding`, `--tint`), not a third plan. Leaderboard (`.lb-*`): 3×2 category cells, 2 then 1 column.

**Header** (`css/nav.css`, `parts/nav.html`): fixed; a light pill (`--card` 90%, blur) with the mark, links and, ≤960px, a 40px menu button; a dark ink action pill separate on the right (`.nav-cta`, 46px). Aligns to `--wide`. Over the dark band `.nav.on-dark` inverts the action. The `.mark` is four squares (three ink, one accent).

**Footer** (`css/footer.css`): one `.panel` with link columns, the check-glyph canvas, a hairline row with copyright, the evidence line and the theme switch (`.theme-switch`, 30px buttons, 40px on phones). Links are 40px tall targets on phones.

## 7. Motion

All easing is `--ease-out: cubic-bezier(0.16, 1, 0.3, 1)` unless a canvas steps it. Durations: hover 150ms, reveal 700ms, tab and chevron 250ms.

| Motion | Where | Behaviour |
|---|---|---|
| Intro | `js/hero.js` | words arrive on squares, the cloud grows from the top and bottom inward, in about 1.3s; then a slow, sparse drift |
| Hero scrub | `hero.js` (`SCRUB_PX` 900) | pinned hero; scroll gathers the cloud into one square that becomes the glyph in the second headline (`.glyph`) |
| Cover transition | `js/transition.js` | `go(url, {from})` grows a canvas field of squares from where the visitor acted (560ms), stores one `sessionStorage` entry (`tr`, valid 10s, for that page), navigates; `playEnter()` on the next page starts with the field covering it and clears it (640ms). `html.tr-in` hides the body until then (fail-safe `tr-safe` after 2s). `parseSite()` validates the typed address |
| Scan in place | `js/result.js`, `.rs-*` | the result page starts as a scan and becomes the report **in place**: skeleton bars at final size (`[data-pend]`, grey `--faint` bars pulsing), a field of squares over the screenshot opens as checks are read (`.rs-reader`), the status row has a fixed 60px height, the title and lead share one grid cell (`.rs-t-scan` / `[data-title]`), the page phases `scan` to `settle` to `done` with a 0.6s swap fade. No layout shift: every box has its final size before content arrives |
| Reveal | `[data-reveal]` | children fade up 18px, 60ms stagger |
| Lists | `.lb-row`, `.fill .sq` | staggered in when scrolled into view |

**Reduced motion** (`prefers-reduced-motion: reduce`): `go()` navigates at once and `playEnter()` does nothing; hero shows the settled cloud and the second headline static under it (no scrub); no reveal, no drift; the waitlist squares and spinner stop; `details` open without animation; every `transition` and `animation` in `.rs-page` and the area demos is off. State changes still happen, just without movement. Do not hide information behind motion.

## 8. Responsive

Designed at **1440 and 390**; verified at 320, 360, 390, 720, 768, 960, 1000, 1440, 1920. Breakpoints in use: 1180, 1000, 960, 720, 400, 350.

- Every grid track is `minmax(0, 1fr)` (or `minmax(0, Nfr)`) so long text and URLs never widen the page; long strings get `overflow-wrap: anywhere`.
- **No sideways page scroll at any width.** No clipped horizontal scrollers on phones.
- Tap targets are at least 40px tall on phones (links in footers get padding, `.btn-sm` is 40, chips 40, summaries 44, switch buttons 40).
- Section padding 100px top and 16px sides under 720px; panels shrink padding but keep the same structure; two-column layouts become one.
- Hero: lines wrap (`white-space: normal`), the scan field stacks (input then full-width button), the lamps hide.
- **Decided phone behaviours:** comparison table shows two columns (tool + where we differ); area tabs are a 2×3 grid with only the first two checks of an area shown, then "See all" link; the waitlist check squares are **hidden on the page and shown only on success**; the report's finding rows collapse to a stacked summary (state, title, severity/area) with the chevron on the right; the report rail becomes a floating pill; globe, edges and skyline cells shrink (16 to 12px, 24 to 16px).

## 9. Accessibility bar

- Skip link first in `<body>` (`.skip`, to `#main`), one `<h1>` per page, landmarks: header/nav, `<main id="main">`, footer; headings in order; `<section aria-labelledby>`.
- **axe: 0 violations in light and dark at 320, 768 and 1440** on every page. Contrast is by token: `--ink-3` on `--bg`/`--panel`, `--not-met-ink`/`-press` for red text, `--on-accent` on accent.
- Everything works by keyboard: visible `:focus-visible` outlines (2px ink, offset 2-3px) on every control, roving tabindex in tabs, arrow keys on the globe, `details` natively.
- Live regions: **one polite region for scans** (`<div class="sr-only" role="status" aria-live="polite" data-live>` in `result.html`); errors use `role="alert"`; demo outputs use `role="status"`. Do not add more live regions per page.
- **Focus is never stolen**: no autofocus, no focus move on load or on scan completion; only on a user's failed submit (first invalid field) or an opened dialog.
- State is never colour alone: squares sit next to a word ("not met"), errors carry a square and text. Decorative canvases and SVG are `aria-hidden="true"`; the globe is focusable with arrow-key rotation (`globe.js`).
- Reduced motion: section 7.
- **Works without JS where stated:** the waitlist form posts and shows the success card via `:target`; the report renders from build-time HTML (`scripts/pages/result.ts`); the leaderboard, price, FAQ and area cards are plain HTML; the footer mark falls back to a static SVG. The `js` class on `<html>` gates every enhancement (`.js [data-reveal]`, `.js .hero.scrub`).

## 10. Anti-patterns we removed (do not bring back)

| Don't | Why |
|---|---|
| Coloured side borders, thick top borders on cards | generic "AI dashboard" look; hairlines only (`.mini-quote` left rule is a leftover, see 12) |
| Uppercase tracked labels | shouts, hard to read, off-voice; labels are sentence-case grey |
| Dashed boxes | reads as "empty drop zone"; use a solid hairline or no box |
| Giant filled square blocks | the motif is many small checks, not slabs |
| Unlit filled tiles (grey placeholders in a grid) | look like a state; unlit is invisible or a faint outline |
| Separate loading and result pages; layout shift when results arrive | the scan fills the report in place with skeletons at final size |
| A count of total checks anywhere | the standard changes monthly; counts go stale and invite "x of y" scoring |
| Tiny noisy squares (≤6px fields, random scatter) | reads as static; squares are 14px+ in fields, 6px only as lamps |
| Clipped horizontal scrollers on phones | content hidden, no scroll affordance; collapse columns instead |
| Hardcoded colours | breaks dark mode and canvases; tokens only |
| Pricing that reads €0 / €9 / €5 as three tiers | founding is a discount on Watch, shown as a strip under the cards |
| Badges, seals, "compliant" | against the voice (section 2) |
| Separate light and dark components | one token set; components never branch on theme |

## 11. Pages and files

Root: `design-variants/final/`. Build: `bun scripts/build.ts` writes `dist/`.

| Page | Shell | Parts (`src/parts/`) | JS (`src/js/`) | Notes |
|---|---|---|---|---|
| index | `src/index.html` | nav, hero, how, areas, globe, evidence, report (leaderboard), price, faq, last, footer | `main.js` plus `hero`, `areas`, `globe`, `footer`, `nav`, `leaderboard`, `theme`, `transition` | rendered parts: `REPORT`, `FILL`, `FIXROW`, `EDGE_TOP`, `EDGE_BOTTOM` from `scripts/render.ts` |
| result | `src/result.html` | nav, result-head, result-stage, result-body, result-end, footer | `result.js` | scan then report; `?url=` runs a scan, `?state=done` shows a finished report; data and markup in `scripts/pages/result.ts` |
| fork | `src/fork.html` | nav, fork-form, footer | `fork.js` | whose site is this: stamp tiles, answers in `aria-live` |
| waitlist | `src/waitlist.html` | nav, waitlist-main, footer | `waitlist.js` | one short form, check squares |
| app (17 screens) | `src/app*.html`: `app` (Sites), `app-site`, `app-run`, `app-reports`, `app-report`, `app-fixes`, `app-fix`, `app-previews`, `app-machines`, `app-settings`, `app-billing`, `app-signin`, `app-register`, `app-check-email`, `app-invite`, `app-onboarding`, plus `app-components` and `app-index` for review | app-head, app-shell-top, app-shell-bottom | `app-<name>.js` on `app-shell.js` | signed-in app, see section 13; markup in `scripts/pages/app-<name>.ts`, list in `scripts/app-screens.json` |

**Build** (`scripts/build.ts`): each `src/<page>.html` is a shell; `%%PART:name%%` is replaced by `src/parts/name.html`, then `%%NAME%%` by a rendered part (index: `render.ts`; other pages: `scripts/pages/<page>.ts` exporting `render()`; a missing key throws). `src/js/<page>.js` (index: `main.js`) is bundled with splitting. **One `styles.css`**: base first, then `nav hero sections report areas globe evidence price faq footer`, then every other file in `src/css` alphabetically (`fork`, `result`, `transition`, `waitlist`). Every page links all of it, so **class names are namespaced by prefix and must not collide**:

| Prefix | Owner | Prefix | Owner |
|---|---|---|---|
| `.btn-`, `.sq-`, `.skip`, `.link` | `base.css` | `.rs-` | result page (`result.css`) |
| `.nav-`, `.wordmark`, `.mark` | `nav.css` | `.fk-` | fork (`fork.css`) |
| `.hero-`, `.field`, `.scan`, `.display`, `.tip` | `hero.css` | `.wl-` | waitlist (`waitlist.css`) |
| `.section`, `.eyebrow`, `.panel`, `.step`, `.art-`, `.mini-` | `sections.css` | `.tr-` | cover, scan field lamps (`transition.css`) |
| `.area`, `.areas-`, `.tab-`, `.ax-`, `.chk`, `.is-` | `areas.css` | `.globe-`, `.edge`, `.shot` | `globe.css` |
| `.ev-` | `evidence.css` | `.lb-` | `report.css` (leaderboard) |
| `.pr-` | `price.css` | `.faq` | `faq.css` |
| `.footer-`, `.fm-`, `.theme-` | `footer.css` | | |
| `.ap-` | app kit (`app.css`) | `.aa-` | app account: sign in to billing (`app-account.css`) |
| `.as-` | app site and run (`app-site.css`) | `.af-` | app fixes, previews, machines (`app-fix.css`) |
| `.ar-` | app reports and client report (`app-report.css`) | | |

A new page takes a new prefix and its own `src/css/<prefix-name>.css`, `src/js/<page>.js`, `src/<page>.html` shell and parts. Reuse the shared nav, footer, `.btn`, `.panel` and tokens; do not restyle them per page. Always include the inline theme script in the head.

## 12. Open items

- **Comparison table claims: the section is off the page** in `apps/web` until the owner verifies them ("Why evidence", `parts/evidence.html` and `css/evidence.css` on `design/site` are the source to restore it from). The claims (`parts/evidence.html`, from `revenue-justanarthur/businesses/just-standards/offer/positioning.md`, 2026-12-12): verify each before publishing. In particular the accessiBe FTC order reference, Oh Dear's and Little Warden's feature lists, Insites' white-label and CRM features, Vercel Deployment Checks and Vercel Agent behaviour, and "Checkly can block a deploy". Prices in positioning (Oh Dear €2-7.50, Little Warden £35-180, Insites from $399) are not shown on the page; keep it so unless re-verified.
- **Sample content vs real scans**: the leaderboard sites are invented and seeded (`render.ts`); the sample report (`result.html?state=done`) and the scan on `?url=` use sample data from `scripts/pages/result.ts` and `js/result.js`, not a live scan; screenshots are `data/sample-site-*.jpg`. Replace with real results (and say "sample" until then) before launch.
- **Leftovers that break the rules above** (fix when next touched): `.wl-founding[data-highlight]::after` uses letter-spacing; `.shot` (globe tooltip) uses 9px type.
- Re-run axe in light and dark at 320/768/1440 on all four pages before launch; this file states the bar, not a fresh result.
- The signed-in app is designed (section 13). Still open there: terms, privacy, imprint and accessibility pages do not exist in this set, so the app's legal links and the marketing footer links are dead until they are written.

## 13. App (signed in)

Same tokens, `.btn`, squares and voice as the site; one kit (`css/app.css`, prefix `ap-`) and page files per area. The top comment of `app.css` is the how-to; this is the summary.

**Shell.** `.ap-app` is a grid: a 272px sidebar and `.ap-main` (`.ap-top` breadcrumbs, search, Add sites; then `.ap-content`, max 1240px). The sidebar is sticky, full viewport height, scrolls on its own, and its grey (`--panel` with a hairline) is painted on `.ap-app` so it runs the full height of any page. At 960px and below it is a left sheet opened by the top bar's menu button. Built by `scripts/app-shell.ts` (`NAV` is the one list of nav items; the search palette and sidebar read it) and `src/js/app-shell.js` (`startApp()`: theme, menus, sheet, palette, dialogs, toasts).

**Page pattern.** `.ap-head` (`h1.ap-title` in the serif, `.ap-lede`, actions on the right) then `.ap-panel` sections (grey, `.ap-panel-head` with an `.ap-h2`, count pill and note) holding white `.ap-card`s. One `h1`, breadcrumbs say where you are, "Add sites" lives only in the top bar and in empty states.

**Components** (all in `app.css`; page files add only what is page-specific):

| Need | Class or helper |
|---|---|
| numbers on a card | `.ap-stat`, `.ap-score[data-tone]`, `.ap-strip` (area squares), `.ap-spark` |
| status | `.ap-chip` + `-met -not-met -manual -cant -running -queued -failed -plain -hollow -ink -lg`; `.ap-chip-stack`; a chip in `.ap-cell-stack` keeps its width |
| table | `.ap-tablewrap > .ap-table`, one component: the wrapper is a container and the table stacks into labelled rows (`data-label` on each `td`) when its own width is under 1040px, `.ap-tablewrap-sm` (four or five columns) under 720px; `.ap-td-site`, `.ap-td-act`, `--ap-trow-x` |
| form | `.ap-field`, `.ap-input`, `.ap-select`, `.ap-seg`, `.ap-check`, `.ap-switch`, `.ap-radio` (square) in `.ap-way` (option card) |
| buttons | `.btn` variants, `.ap-danger` (red; solid on a dialog's submit), `.ap-icon-btn`, busy = `aria-busy="true"` |
| other | `.ap-stepper`, `.ap-copy` (copy box), `.ap-dl` and `.ap-dl-rows` (key and value), `.ap-notice`, `.ap-toasts`, `.ap-dialog`, `.ap-sheet` |
| renderers | `src/js/app-kit.ts` (icons, chip, fav, time, spark: build and browser share it), `scripts/app-data.ts` (score, strip, siteCard, siteTable, stat, tick) |

**States.** `?state=` is read in the head into `html[data-ap-state]`. Wrap the loaded content in `.ap-when-data`, give an empty state in `.ap-when-empty` (`.ap-empty`, a tick or squares, one action) and a skeleton in `.ap-when-loading` made of the real markup with `.ap-skeleton`, so nothing shifts. Failures say what happened, what was kept and what to do (`.ap-notice-error`); steps that did not run say "Not run".

**Numbers are Inter.** Every figure that is read as a figure (stats, scores, counts, money, dates, versions, step counters) is Inter with `font-variant-numeric: tabular-nums`, weight 500, at any size, because Instrument Serif's 1 reads as an l. The serif is for page titles, empty-state titles and headings of the client report. Never set a digit in the serif by itself. The marketing pages keep their serif numbers.

**One sample world.** `src/data/app.json` is the account; `app-site-model.ts` builds a site's findings from it and `app-site.json`; `app-report.json` is the monthly report text. A site's score is the weighted share of measured checks (must-have 3, should-have 2, other 1; manual, couldn't measure and not applicable are left out), so the dashboard card, the site page, the reports list and the client report show the same score, must-haves not met, area squares and history. Builds throw when they disagree (`app-data.ts` for app.json, `app-report-data.ts` for the report): change a score by changing the data, then run `bun scripts/build.ts`. just-agents is the real sample scan: 48, 14 must-haves not met.

**Check before you commit a screen.** `node scripts/app-check.mjs [page ...]` (overflow, clipped text, tap targets, axe, console, at 320 to 1920 in light and dark; one browser slot).
