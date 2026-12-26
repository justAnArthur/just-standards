# Writing packs

A pack is a folder of standards. The packs in `packs/` ship with just-standards and are generic: what any site or repo should meet. Anyone can write their own packs in their own repo and load them into a workspace as a **pack source**, next to the built-in ones. [standards-justanarthur](https://github.com/justAnArthur/standards-justanarthur) is one.

## A pack source

```text
my-standards/
  standards.yml                    sdk: 1, the SDK major its checks are written against
  package.json                     devDependencies: just-standards (types and tests), typescript, @types/bun
  packs/
    <pack>/
      pack.yml                     id (the folder's name), version, title, description, area, items, changelog
      sources.lock.json            what `standards sources` last read of each URL the pack's items cite
      notes.md                     what a fixer should know about code this pack applies to (optional)
      <helper>.ts                  code shared by this pack's items (optional)
      items/<item>/
        item.yml                   the standard: why, basis, group, tags, severity, strength, scope, stacks, runs_on, cost, interval, settings, check
        recipe.md                  how a worker fixes it (packs/RECIPE.md)
        check.ts                   for `kind: script` or a browser `script` (`runs_repo_code: true` when it runs the repo's own programs)
        check.test.ts              tests, with a fixture the check must fail
```

`pack.yml` and `item.yml` have the same format as the built-in packs (`engine/core/workspace/schema.ts`). Copy a built-in pack to start.

## Rules

1. **A pack is self-contained.** Its code imports `just-standards/sdk` (and its subpaths), npm packages, and files inside its own folder. It never imports the engine's files (`../../core/…`) or another pack's (`../../seo/shared.ts`). `standards validate` fails any import that reaches outside the pack. If two packs need the same helper, it belongs in the SDK: open a PR to just-standards.
2. **Pack ids are unique across sources.** A source can't reuse the id of a built-in pack or another source's pack; the workspace refuses to load it. Prefix house packs if in doubt (`acme-seo`).
3. **`requires` goes by key.** An item may require `pack/item` from any loaded pack (`brand-media/og-video` requires `ai-ready/brand-assets`). `validate` fails a key that no loaded pack has. Requiring another source's pack means that source must be in the workspace too: say so in your README.
4. **Version and log changes.** Bump `version` in `pack.yml`, add a `changelog` entry that says what kind of change it is (`change`, below), and give new items `since:`. Bump an item's own `version` whenever what its check measures changes: the check, a threshold, its severity. Businesses can pin `pack@version`.
5. **Moving an item changes its key.** Saved results and `std:` labels use `pack/item`: list the old key in the item's `aliases`, and say so in both changelogs.

## The item, field by field

Packs are of three kinds (`kind` in `pack.yml`), so a pack answers one question:

| Kind | Checked on | Built-in packs |
|---|---|---|
| `outcome` | the live URL, or a PR's preview | `seo`, `sharing`, `ai-visibility`, `performance`, `accessibility`, `security`, `lawful-eu`, `lawful-de`, `lawful-sk`, `content`, `brand`, `measurement` |
| `vertical` | the live URL, only when the site has the feature | `i18n` (more than one language), `local-business` (places to visit) |
| `implementation` | the repo | `security-source`, `code-quality`, `repo`, `nextjs`, `payload`, `architecture` |

Inside a pack, items sit in **groups**: a group is one fix site (`security/headers` is one `headers()` block). The key stays `pack/item`; the group is a field.

```yaml
id: og-image
group: media                      # its group in the pack
tags: [sharing, seo, brand]       # what it is about; replaces the single `category`, which older files may still give
severity: must                    # rules below
strength: substance               # substance | format | presence | external: how much a pass proves
scope: crawl                      # home | pages | crawl | sitemap | repo | github | dns | external: what the check reads
applies_when:
  feature: multilingual           # multilingual | locations | trackers | cookies | login | cms | video; without it: n/a
stacks: [{ name: next, version: ">=15" }]  # only for checkouts that use one of these (next | payload | astro | typescript); `[next]` for any version
requires: [brand/icons]           # must pass first: a fix builds on it
implies: []                       # passing this makes those not applicable (a stricter item covers a looser one)
fix: auto                         # auto | propose: propose never writes code, it files a proposal
layer: site                       # site | toolkit | ui | cms-content | infra | person: who owns the fix
aliases: [website/og-image]       # keys it had before it moved
merged: []                        # those aliases that were other items merged into it: their waivers don't carry over
history: false                    # true when its check reads the repo's git history: the checkout is a full clone, never shallow
```

`applies_when.dependency` (with `version`) is the older way to say `stacks`: it still works, and `standards validate` warns.

**Ratchet items.** An item with `ratchet: true` adopts a repo's existing debt without waiving it. Its check returns `findings` (`{ file, rule?, line? }`, from `just-standards/sdk`) with a fail. `standards baseline <business> <asset>` records them, file by file and rule by rule, in the asset's `.standards/baseline.json`, which the repo commits. After that, the cell fails:
- a finding the baseline doesn't cover;
- a baseline that allows more than the code has, until it's tightened;
- a baseline that grew against the one on the default branch (`origin/HEAD`), so adding an entry in a PR is never a quiet waiver.

What a ratchet item must and mustn't do:
- **Its check is a script that fails only through its findings.** A fail whose findings the baseline covers becomes a pass. A fail that names no findings stays a fail.
- **It needs a local checkout whose default branch is fetched** (`origin/HEAD`). In CI, `actions/checkout` sets neither: fetch the default branch and run `git remote set-head origin <branch>`, or the cell is an error. Git also runs only in a checkout whose own config is plain: of what `actions/checkout` saves there with its token (`persist-credentials`, on by default) only the shape it writes today is allowed, and `persist-credentials: false` keeps the token out of the checkout. The rule reduces what a checkout's own settings can do, no more: run checks only in a checkout you or your CI made.
- **Findings are counted by path.** Debt moved to a renamed file is new under its new path, so a rename and its baseline entry land on the default branch apart from new work.
- **Each item's first entry may hold anything.** An item already in the default branch's baseline is held to it.

**Severity rules**, so they stop drifting:
- `must`: illegal (EU consumer, privacy and accessibility law), a security exposure, broken for visitors, or losing money (the booking path, field Core Web Vitals).
- `should`: what a good site does, with a measurable effect.
- `nice`: polish and cross-checks (`observatory`, `one-h1`, repo topics).
- A `presence` item is never `must`: `standards validate` fails it.
- A `must` rests on a source. A practice is `must` only in Built well, where a repo without a lockfile is broken whatever the authority: `standards validate` fails a practice `must` anywhere else.
- An item can be `must` in a vertical and absent elsewhere.

**Strength.** `substance` inspects the value itself (bytes, rendered text, a run of the tool); `format` checks its shape; `presence` only that it exists; `external` trusts another service's verdict.

**Scope.** For a declarative check, `validate` derives what it reads and fails a `scope` that says otherwise; a `script` check's scope is what it declares. An item whose `why` or "Done when" claims every page must read the crawl.

**Not applicable.** An item with `applies_when.feature` is checked only on sites that have the feature, detected on the home page (`engine/core/checks/features.ts`). Without it the cell is `na`, shown in the grid and counted as neither pass nor fail. A passing item's `implies` turns the implied cells `na` too.

**Fix mode.** `fix: propose` is the default for items tagged `stack` or `structure`, and is set on media, migrations, redirects, CSP and consent items: they need a person's decision, so a worker writes a proposal, not code.

**Dependencies.** `requires` must have no cycle, and an outcome or vertical item doesn't require an implementation item (nor the reverse); `implies` may cross.

**Moving an item.** Give it `aliases: [old/key]`. Saved results, waivers, `std:` labels, `requires` and `--item` find it by the old key, and a business adopting the old pack keeps getting it (`standards validate` warns, saying which packs to adopt and drop).

**Merging items.** When another item is merged into this one, its key goes into `aliases` and also into `merged`. It still finds the item, but a waiver saved under it doesn't waive this one (it waived a narrower check; `standards validate` names it as dropped), and a pass saved under it never counts as this item's.

## Settings

Some items need input the asset can't show: the selectors a sending domain publishes its DKIM keys under, the languages an offer page is written for. Such an item declares its settings in `item.yml`, as a JSON Schema of an object, and the asset sets them under the item's key:

```yaml
# packs/<pack>/items/dkim/item.yml
settings:
  type: object
  properties:
    selectors:
      type: array
      items: { type: string, pattern: "^[a-z0-9._-]+$" }
      minItems: 1
      description: the selectors the domain's mail services sign with
check:
  kind: script

# businesses/acme.yml
assets:
  - id: mail
    kind: newsletter
    url: https://send.acme.cz
    settings:
      deliverability/dkim: { selectors: [s1, brevo1] }
```

The check reads them as `ctx.settings`, typed by `Context<S>`: `export default async function dkim(ctx: Context<{ selectors?: string[] }>)`. What it gets:

- **Held to the schema, defaults filled in.** The engine reads the schema with zod's `fromJSONSchema` and refuses any property it doesn't name, so a misspelt setting is an error, never ignored. An asset that sets none gives the check `{}` as the schema reads it (its `default`s); a property in `required` then makes the cell an error with the reason `prerequisite` until the asset sets it.
- **Checked twice.** When the workspace loads (`standards validate` fails), and again before the check runs, for a host that builds the asset itself. Settings that don't hold, settings for an item that takes none or doesn't apply to the asset's kind, and a key no loaded item has are refused.
- **Only code reads them.** An item with `settings` has a `script` check, or a browser check with a `script`; `standards validate` refuses one on a declarative check.
- **By key or alias.** An asset may set them under a key the item moved from (`aliases`), not under one merged into it.

Settings are what the check needs to measure, never a way to pass it: a cell that doesn't apply gets a waiver, with its reason. When an item gains a setting that changes what a default measures, bump its version as for any change to its check.

## The model

Every pack and item says what it answers, why we may say it, where it applies, and where and how often it runs. `standards validate` holds every pack to this, built-in or from a pack source; loading never refuses an older pack, so a source can migrate at its own pace.

### Areas

A pack answers one of eight questions, its `area` in `pack.yml`. Every item takes its pack's area, so one pack never spans two, and a group (one fix site) never does either. Reports, the overview and the gate list the areas in this order.

| Area | What it answers | Built-in packs |
|---|---|---|
| `lawful` | Does it meet the law where it sells? | `lawful-eu`, `lawful-de`, `lawful-sk` |
| `found` | Can search engines and AI agents find, read and cite it? | `seo`, `ai-visibility`, `sharing`, `i18n`, `local-business` |
| `fast` | Does it load and respond fast for real visitors? | `performance` |
| `safe` | Is it secure for its visitors and its owner? | `security` (the live site), `security-source` (the repo) |
| `usable` | Can everyone use it, with any ability or device? | `accessibility` |
| `trustworthy` | Is it honest, current and complete, and does it look the part? | `content`, `brand` |
| `converts` | Can a visitor do what the site is for? | `measurement` |
| `built-well` | Is the code maintainable and correct? (needs the repo) | `code-quality`, `repo`, `nextjs`, `payload`, `architecture` |

An item that belongs to another area moves to a pack of that area, with its old key in `aliases`. Tags stay, as topics to search and filter by.

### Basis

Every item says why it is in the standard, as one of two kinds:

```yaml
basis:
  kind: source
  sources:
    - title: Regulation (EU) 2016/679, Article 7(3)
      url: https://eur-lex.europa.eu/eli/reg/2016/679/oj
      type: law                   # law | regulator | spec | official-docs
      section: Art. 7(3)          # optional: the article, section or heading it follows
  practice:                       # optional: a part of the check the sources don't set (a measure, a threshold)
    why: WCAG 2.4.7 asks for visible focus and sets no measure; the floor is ours, from these cases.
    references: [{ title: …, url: … }]
# or
basis:
  kind: practice
  why: A favicon is how a tab and a bookmark are recognised; without one the site looks unfinished.
  references:                     # optional: craft sources that describe the practice, without authority
    - { title: …, url: … }
```

- **`law`** is a statute or regulation (EUR-Lex, Slov-Lex); **`regulator`** a body that enforces one (the EDPB, a data protection authority); **`spec`** a standard (W3C, WHATWG, an RFC, schema.org, Open Graph); **`official-docs`** the docs of the vendor or project the item is about (Google Search Central, MDN, Next.js).
- **A practice has a sentence of `why`**, and shows as "best practice" wherever results are shown. A source basis's `practice` (the part of the check, such as a threshold, that its sources don't set) is recorded with the item: `standards validate` checks its why and `standards sources` watches its references. Nothing shows it in results yet.
- **A Lawful item rests on the law:** it cites at least one `law` or `regulator` source, and is never a practice.
- **A practice is never `must`**, except in Built well (above).
- **Every URL is in the pack's `sources.lock.json`**, so `standards sources` can tell when a page changed for a person to re-read. A practice's references are watched too.
- The older `sources:` list still loads; `standards validate` asks for a basis instead.

### Jurisdictions

`jurisdictions` names where the law an item follows applies: `eu` (every member state), or a country in lower case (`de`, `sk`, `us`), with a subdivision where its own law differs (`us-ca`). Every Lawful item names them; an item without them applies everywhere. A site's jurisdiction will be detected, never set: from its imprint, its domain, its language and its currency, with a national item applying only when the detection is sure. Until that detection lands the engine doesn't read the field, and a Lawful item applies to every site, as before.

### Where and how often it runs

| Field | Values | Says |
|---|---|---|
| `runs_on` | `anonymous`, `site`, `source` | `anonymous`: on a scan of any URL; `site`: only on a saved site (a quota such as PageSpeed's, a rate limit such as the Observatory's, or probes the owner must allow, as `intrusive` items are); `source`: only with the site's repo |
| `cost` | `free`, `model` | `model`: its check asks a model (an `ai` check, or a script that imports `ai` from `just-standards/sdk`), so it runs within the AI budget (a scan's, or `STANDARDS_AI_RUN_USD` in `standards check`) |
| `level` | `repo`, `app` | only on items that read the repo: `repo` runs once per repo and shows on every site of it; `app` runs on each site's app folder (`perApp`, `above`), so three apps in one monorepo get three results |
| `interval` | `daily`, `weekly`, `monthly` | how long a result stays fresh before the watch re-checks it; an owner can override it per site |

The engine doesn't act on these yet: they are declared now for the anonymous scan, the AI budget and the watch that will read them. The defaults: TLS, HTTP behaviour, headers and cookie consent `daily`; crawl-based SEO, links, accessibility and repo items `weekly`; pages that rarely change (the privacy policy, the imprint, the terms, `llms.txt`, `security.txt`) `monthly`.

`standards validate` asks every item for `runs_on`, `cost` and `interval`, and fails:
- a `psi` check or an `intrusive` item that runs `anonymous`;
- a `repo` or `github` check that doesn't run on `source`;
- a `source` item without a `level`, or a `level` on any other;
- an item whose check asks the AI judge without `cost: model` (read from its code: an early warning; the judge itself refuses such an item at run time).

### Changes

Each changelog entry says what kind of change it is, in `change` (one kind, or a list when a version holds several):

| `change` | Means | The item's `version` |
|---|---|---|
| `added` | a new item (with `since:`) | starts at 1 |
| `tightened` | more sites will be not met | goes up |
| `loosened` | fewer sites will be not met | goes up |
| `fixed-false-positive` | a site that meets the standard was not met | goes up |
| `severity` | moved between `must`, `should` and `nice` | goes up |
| `moved` | a new key, the old one in `aliases` | stays |
| `editorial` | nothing measured changed: wording, the basis, a recipe | stays |
| `removed` | the item left the pack | — |

An `editorial` change keeps every site's saved results current. Entries dated from 2026-12-12 on need a `change`; older ones were written before it.

### Verified packs and the fixtures bar

The standard is the packs marked `verified: true`, released together. Only this repo's packs may say so, and a verified pack is `strict: true`. Every item of a verified pack has fixtures in its tests:
- a page or repo it must pass (a test that expects `pass`);
- a junk fixture it must fail (`junk: …`, the strict rule);
- each path to `manual` its script has, or that its `manual:` list implies;
- `na`, where its script returns `na` itself (an `na` the engine decides, for a feature or a stack, is tested once in the engine).

`standards validate` reads them from the test files: errors in a verified pack, warnings elsewhere (`--warnings` lists them).

`manual:` lists what automation never covers on an item ("the alt text says what the image shows"): a report shows it for a person to look at, even when the check is met, so a met item never claims more than it checked.

### Adding sources without conflicts

Each pack keeps its own `sources.lock.json`, beside its `pack.yml`. A session that works on some packs touches only their locks, so sessions on different packs never conflict over them:

1. Cite the new source in the item's `basis`.
2. Run `standards sources --add --pack <pack>`: it reads the pack's sources and locks the new ones. A source whose page changed since it was locked stays as it was.
3. Commit the lock with the item.

A changed source is accepted only after a person re-read it and brought the item in line: `standards sources --update --pack <pack>`. Two sessions on the same pack can still both add lines to its lock: keep either side of the conflict and run `--add` again after the merge.

### A source its site blocks

Some sites answer `standards sources` with a bot challenge (EUR-Lex answers with an HTTP 202 and no page): the source shows as `blocked` and can't be locked from a fetch. Don't get around the wall; read the page as a person does and lock it from that copy:

1. Open the URL the item cites in your own browser and save the page: "Save Page As", **Webpage, HTML Only** (the page as the server sent it, so its text hashes as a fetch of it would).
2. Run `standards sources --add --pack <pack> --from-file <saved.html> --url '<cited url>'`, the URL exactly as the item cites it, `#fragment` included.

It locks that one source with `via: "saved-page"`, the file's date as `saved_at` and the time it read the file as `checked_at`. It refuses:

- a URL no item of the pack cites, exactly as cited;
- a file that isn't a plain HTML save: an MHTML archive, or a "Webpage, Complete" save (it points at a `<name>_files/` folder);
- a file that isn't that page: every canonical, `og:url` or browser saved-from URL in it must name the cited URL (its fragment aside), and it must carry one, or, on EUR-Lex, its text must hold the document's header, `<CELEX> — <LANG> — <dd.mm.yyyy>`, with the URL's CELEX number, language and consolidation date (the number alone is not enough: an info page, a search result or a list of versions names it too);
- a file in another language than the URL asks for (its `<html lang>`, against `/legal-content/EN/…`);
- a file without the cited `#fragment`, or dated in the future.

A saved page that differs from the lock leaves the lock as it was, as `--add` does; `--update` replaces it after you re-read the page.

`standards sources` keeps fetching such a source. While the site still blocks it, it reports `blocked …, kept from saved page dated <date>`: the lock is as old as that copy, so save the page again when it may have changed. A fetch that matches the saved page confirms it (its `checked_at` moves on, `via` stays); one that differs reports `changed …, locked from a saved page dated <date>`, since the difference may come from how the page was saved.

## Strict checks

A pass must mean a real solution, not the cheapest value that turns the cell green. A pack with `strict: true` in `pack.yml` is held to these by `standards validate`; for other packs they are warnings (`--warnings` lists them).

1. **Junk fails.** Each item's folder has a test named `junk: …` that serves the cheapest hack known to pass a weak check (an og:video that is an HTML page, `"lint": "true"`, a title of spaces) and asserts the check fails.
2. **The check is as wide as the claim.** An item whose `why` or recipe says "every page" or "every response" crawls (`kind: crawl`, a browser `sample`), never the home page alone.
3. **The recipe says who owns the fix and what it may not do:** `## Owning layer` and `## Forbidden shortcuts` (see [RECIPE.md](RECIPE.md)).
4. **A `must` item has a rubric:** `verify.md`, with `## Accept only if` and `## Reject if`, for the reviewer (below).

The declarative matchers that make substance checks possible without code:

| Matcher | Does |
|---|---|
| `select` | every matching element must hold the assertions; `any: true` asks for one of them (several JSON-LD blocks) |
| values | trimmed; blank counts as missing, so `content=" "` is no description |
| `follow: { sniff, image, video, min_bytes, max_bytes }` | fetches the URL and reads its bytes: the real format by magic numbers, an image's decoded size, a video's duration, codecs and width (MP4 parsed, WebM through ffprobe); sizes are bytes read, chunked bodies included |
| `differs_from: [{ select, attr }]` | the value isn't a copy of another field of the page (a description that is the title) |
| `visible_text: true` | the value is written in the page's visible text, not only in markup or a hidden element |
| `jsonld: { type, required, visible }` | JSON-LD nodes of the type (`@graph` and nested included), each with the required properties, and the `visible` ones written on the page |
| `same_for_ua: [googlebot, gptbot]` | the page each crawler gets has the browser's status, robots directives, canonical, title and text |
| `in_sitemap: true` (crawl) | pages the crawl found by following links are in the sitemap |

In a `browser` check, `axe: { impact, rules, tags }` keeps an item to the violations of its own axe rules (`color-contrast`) or tags (`wcag143`), so the rules can be split between items, each with its own basis and recipe. Browser items without a `probe` share their page loads and their axe run, one per page and viewport in a check run.

A crawl is the home page, half its sample spread over the sitemap and half found by following internal links three levels down, so a sitemap that lists one URL can't shrink it. `just-standards/sdk/image` and `just-standards/sdk/text` give script checks the same tools: `sniff`, `imageSize`, `videoInfo`, `visibleText`, `jsonLdNodes`, `shownOn`.

## The SDK

Everything a check needs, behind one stable name. When a source loads, the engine links `<source>/node_modules/just-standards` to itself, unless the source installed its own copy. So a check always runs against the SDK of the engine running it. `standards.yml` `sdk:` says which major the checks need; an engine that serves an older one refuses the source.

| Import | What it gives |
|---|---|
| `just-standards/sdk` | The check `Context` (`Context<S>`: `ctx.settings` typed as the item's settings, above) and `Outcome` types; `crawl`, `sitemapPages`, `sitemapText`, `sitemapLocs` (gzip and text sitemaps too), `spread`, `pathOf`, `hostOf` (pages of a site); `http`, `resolve`, `isPreview` (a URL on the deploy preview being checked), `get` (in a scan, identical reads are sent once; `cache: 'no-store'` for a request of its own), `timed` (a request and its time to first byte, its wait in the site's queue left out), `checker` and `withChecker(userAgent)` (the name every request of the checker sends, alone or after a user agent of your own), `local`, `sameUrl` (requests and declarative expectations); `select`, `decode` (HTML); `ai`, `readable` (an AI judge); browser `Visit` and `Focus` types `closeBrowser` and `AXE_TAGS` (the axe tags the engine runs); `clickConsent`, `dismissConsent`, `siteOf`, `trackingCookie` (consent and trackers); `run` (gh); `installDeps`, `managerOf`; `expandHome`; `Item`, `LoadedItem`, `Asset`, `Business`, `Check`; `runCheck`; `SDK_VERSION` |
| `just-standards/sdk/checkout` | `checkout(ctx)`: the asset's tracked files, from its local checkout or its default branch on GitHub; `above(co, names)`: files above a monorepo app's folder (its workspace's lockfile, `.npmrc`); `inRepo(ctx, judge)`: runs `judge` on the checkout and turns its `Verdict` (`{ fail }`, `{ pass }`, `{ na }` or `{ error, reason? }`, each the evidence) into the outcome |
| `just-standards/sdk/modules` | A repo's code: `isCode`, `isTest`, `isGenerated`, `isSource` (code a person maintains), `isDeployed` (source outside test, fixture and mock folders, and outside tests, mocks, examples and scripts folders at a package's root, where they can't be routes), `NOT_DEPLOYED` (those folders, for config files); `importGraph`, `modulesOf`, `deepImports`, `siblingCycles`, `flatFolders` |
| `just-standards/sdk/evidence` | Evidence wording: `listed(items, max = 5, separator = '; ')` (the first few and how many more; `sdk/next`'s `listed` is a different, fixed `, ` format), `plural(count, one, many)` |
| `just-standards/sdk/next` | Next.js apps in a checkout: `perApp`, `nextApps`, `versionOf`, `atLeast`, `grep`, `codeLines`, `configText`… |
| `just-standards/sdk/payload` | Payload apps: `perPayloadApp`, `perPayloadAppOrNa` (`na` when no app applies), `PayloadApp`, `codeOf`, `callArgs` (the `{…}` argument of each call to a function) |
| `just-standards/sdk/secrets` | Config and example values: `placeholder` (a blank to fill by its whole shape, never by a word inside a random run), `literal` (a shell default read as its value), `urlPasswords` and `realPassword` (a URL's password and whether it may be real), `reservedHost`, `placeholderHost`, `madeUpPassword`; `credentialsIn` (what on a line looks like a secret, by rule id, never the value), `passwordUrls`, `entropy` |
| `just-standards/sdk/lockfiles` | The versions a lockfile pins, without installing: `parseLockfile`, `readLockfile`, `directVersions`, `readDirect` (the version a manifest itself gets), `lockfilesFor`, `lockfilesOf`, `LOCKFILES`, `markDev`; the package.json files asking for them: `manifestsOf`, `productionRoots` |
| `just-standards/sdk/site` | A website's pages: `homePage(ctx)` (the home page's response, or the error to return), `unreadHome(ctx)` (the error of a check that found no home page to read), `crawledSite(ctx)` (the crawl's home page and the pages read, or the error to return), `isHome`, `anchorsOf` (every `<a href>` as written, in or out of the footer), `imagesOf` (`img` and `picture` sources, with the link each sits in), `srcsetUrls` (every URL a `srcset` names, parsed as the HTML standard does), `pool`; evidence: `some`, `short`, `tail`, `decoded` |
| `just-standards/sdk/links` | Legal and contact links by language: `legalLinks`, `linksOf`, `langOf`, `reachable`, `readPages`, `unlessUnread`, `standing`, `pagesFound` and `linksFound` (where a failing outcome's problems are, as data beside its evidence), `PRIVACY`, `TERMS`… |
| `just-standards/sdk/legal` | A site's legal pages, for any jurisdiction's pack: `readLegalPage`, `baselineOf` (a real page, not a soft 404), `matchIn` and `reads` (patterns per language), `legalNames`, `operatorNames`, `companyIds`, `validId`, `validVat`, `vatCandidate`, `emailsOf` (an e-mail address as written, in brackets against harvesters or behind Cloudflare's protection) and `cfDecode` (a Cloudflare-protected address), `readLanguage` (a page's language, its declared one unless the text plainly reads as the one its link expects), `rendersInBrowser` (an app shell or bot challenge, not a page to read)… |
| `just-standards/sdk/money` | `AMOUNT`: an amount with its currency, either side (`29 €`, `€29`, `1 290 Kč`) |
| `just-standards/sdk/places` | Places and JSON-LD: `jsonLd`, `isLocalBusiness`, `placeOf`, `samePlace`, `textOf`, `footerOf`… |
| `just-standards/sdk/pages` | Finding a site's FAQ and pricing pages: `findPages`, `jsonLdOf` |
| `just-standards/sdk/seo` | The crawl's HTML pages: `htmlPages` (and `isHome`, `pool`, `some` from `site`) |
| `just-standards/sdk/probe` | For a browser `probe`: `closeBanner(page)` (the cookie banner out of the way), `scrollThrough(page)` (lazy content loaded) |
| `just-standards/sdk/npm` | `npmLatest(name)`: a package's latest version on the npm registry (`STANDARDS_NPM_REGISTRY`); `scopeRegistries(npmrc)`, `scopedLatest(name, registry, token)` and `Unreadable`: a scope's private registry (the token goes to GitHub Packages alone; any other is asked without one) |
| `just-standards/sdk/image` | `imageSize(bytes)`: format and pixel size from the header |
| `just-standards/sdk/firewall` | A host refusing the checker instead of answering: `answerOf` (what a status and headers come to), `refused`, `refusal` (with why, for the evidence), `refusalAt` (the answer for a file of a site), `unreadReason` (the reason of a home page that wasn't read), `knownRefusal`, `challenged(response)` (a bot challenge or rate limit instead of the page), `challengeMarked`, `challengedBy`, `firewallOf`, `mitigation`, `bypassed` |
| `just-standards/sdk/tools` | Hosted tools a call to action hands a visitor to: `toolOf(url)` (`booking`, `checkout`, `form`, or undefined, by the host or a parent domain of it), `TOOL_HOSTS` (the hosts by kind), `ToolKind` |
| `just-standards/sdk/testing/web` | `site`, `html`: a local site for http and crawl checks |
| `just-standards/sdk/testing/browser` | `serve`, `checkItem`, `browserAvailable`: browser checks against a local page |
| `just-standards/sdk/testing/next` | `gitRepo`, `contextOf`: a checkout fixture for code checks |
| `just-standards/sdk/testing/repo` | the same, for repo checks |
| `just-standards/sdk/testing/places` | JSON-LD and place fixtures |

Anything not listed is the engine's internals and may change without notice.

### Getting past a site's firewall

The checker is polite to a checked site by itself: every check of a run shares one queue per site, so at most `STANDARDS_PER_SITE` (2) requests and browser page loads reach it at once, each request starting `STANDARDS_SITE_GAP_MS` (100 ms, jittered by half either way) after the last. A request the site's firewall turns away (a marked challenge, whatever its status, or a 429) is asked once more after its `Retry-After` or `STANDARDS_RETRY_MS` (3 s, jittered); one turned away again is reported as *challenged after retry*, and the site's later refusals in that run aren't asked twice. Any other refusal is the host's final answer and isn't retried, except that a crawl asks once more for a page that answered 403, a server error or nothing.

A site's firewall can challenge the checker: checks then fail with "the host's firewall challenged the checker", and timing checks (`performance/ttfb`) measure the challenge, not the site. Each website has its own bypass secret: an asset names it with `check_bypass`, and every request the checks make to that site carries it as

```http
x-standards-check: <the site's secret>
x-vercel-protection-bypass: <the site's secret>
```

```yaml
# businesses/acme.yml
assets:
  - id: site
    kind: website
    url: https://acme.example.com
    check_bypass: acme-bypass        # a secret's name, not its value
```

The value comes from `STANDARDS_SECRET_<NAME>` in the environment of `standards check` (`STANDARDS_SECRET_ACME_BYPASS` here), else from the workspace's git-ignored `secrets.yml` (`acme-bypass: <value>`). In the hosted app, an owner sets it under the business's **Settings → Assets**, on each website; it is kept encrypted, never shown again, and handed only to the engine process that checks that website alone, in a sandbox where no repo is cloned or installed.

It goes only to its own asset's origin (with and without `www.`), and to that site's preview when a fix is checked, through `get` and the browser's page loads, never to another host: not another checked site, PageSpeed, W3C Nu, npm, GitHub or a third party the page loads. A redirect to another origin goes out without it, and so do the browser's subresources (scripts, images), whose redirects it can't see before they are followed. The engine keeps it from every program it starts: a checked repo's tools get `toolEnv` (no tokens at all), git and gh `hostEnv` (no secret, no registry or API key), and the AI judge only its sign-in.

A scan of one URL sends it with `standards scan <url> --check-bypass`, which reads the value from `STANDARDS_SECRET_CHECK_BYPASS` and from nowhere else: never from the command line, and never unasked, so a secret left in the environment reaches no site you merely scan. It goes to the scanned site's host, with and without `www.`, over HTTPS only. There the browser's files and calls to the site carry it too, each request by itself and no redirect after it. What the site answers is read with the secret blanked, and any 12 characters of it in a row; a page that shows its visitors their request headers isn't read in the browser nor pictured. Only an encoded copy (base64, say), or one drawn without page text (a canvas, an image, a stylesheet's `content`, a closed shadow root), or split over several fields, isn't recognized. Nothing with the secret in its address is asked for, and nothing with it in a header or a body is sent to another host, unless a page the site opens itself does it, or a worker, a prerender rule, a WebSocket to another host, or a body too big for Chromium to show: a site that hands the secret on that way gives it away itself. A service worker isn't installed on such a scan, and the site's own WebSockets stay open and silent. The value must be 16 to 256 letters, digits, dots, dashes, tildes or underscores.

Each site owner sets their own value, and holds the key to their own site only. Make one of 32 letters and digits (the settings' **Generate** button, or `openssl rand -hex 16`). To let the checker through on Vercel, in the project's **Firewall** tab add a **Custom Rule**:

- **If** `Request Header` `x-standards-check` `Equals` the site's secret,
- **Then** `Bypass`,

and publish the change. The rule skips the firewall's challenges, rate limits and managed rules for those requests only. Cloudflare's equivalent is a WAF custom rule `http.request.headers["x-standards-check"][0] eq "<secret>"` with the action *Skip*. To rotate it, add a rule for the new value, save the new secret on the asset, then delete the old rule.

On Vercel, the platform's own challenges (traffic from cloud addresses such as the checker's sandbox) aren't skipped by a WAF rule. The checker therefore also sends the secret as `x-vercel-protection-bypass`: set the project's **Protection Bypass for Automation** secret (Settings → Deployment Protection) to the same value, which must then be exactly 32 characters.

The deployment-wide `CHECK_BYPASS_TOKEN` of earlier versions is no longer read: one value shared by every site would let each site owner past every other site's firewall, and it sat in the environment of every check. Give each website its own secret as above, update its firewall rule and Vercel bypass to that value, then remove `CHECK_BYPASS_TOKEN`.

## Loading a source

In the workspace, `packs.yml`:

```yaml
- id: acme
  git: https://github.com/acme/standards.git   # cloned into .state/pack-sources/acme by `standards packs sync`
  ref: v1.2.0                                    # a tag, branch or commit; the default branch if left out
- id: mine
  path: ~/Projects/my-standards                  # a local checkout, used as it is (for developing a source)
```

`standards packs` lists every loaded pack with its source, and `standards validate` checks recipes, `requires` and imports across all of them. A workspace's own `packs/` folder still loads last and may replace any pack, for local experiments. A pack's folder is named by its `id`: a `pack.yml` with another id is refused, wherever it is. A source may not be called `built-in` or `workspace`. A source's `aliases` name only keys of its own: not a key in a pack the built-in packs or another source supply, nor one an item of theirs has or already lists as an alias. Renaming or retiring the source's own pack (`aliases: [old-pack/item]`) is fine, and a source may supply a retired pack id, but none of its items may have a key that an item of another origin lists as an old key.

## How a fix is judged

A pass counts only when the check passes *and* an independent reviewer accepted the change that made it pass.

1. **Propose or fix.** An item with `fix: propose`, or owned by `infra` or a `person`, gets a proposal run: the worker reads the code and calls `propose` (problem, evidence, options with trade-offs, the recommended one, blast radius). Edit tools are refused in that run.
2. **Context note first.** In a fix run the worker calls `context` before any edit: the failing evidence, the owning layer and whether this repo is it, the files and callers, the helpers it reuses, the plan. A Claude Code hook refuses edits, commits and PRs until the note exists. If another layer owns the fix, the worker calls `propose` instead.
3. **Strict check on the preview.** The worker is sent back while an item still fails, as before.
4. **Independent review.** A separate Claude Code process reviews the diff, on the worker's `review.must_model` (Opus 5.5) for runs with a `must` item and `review.model` (Sonnet) otherwise. It sees the diff, each item's `verify.md` and Forbidden shortcuts, and the check's evidence. It can only Read, Grep and Glob a checkout of the base commit, and never sees the worker's transcript or note. It needs Claude Code 2.1.299 or later: with an older one the run ends `unreviewed`, and `standards review <run>` reviews it after an update. It answers through `review`: accept or reject, with reasons.
5. **One retry.** A reject sends the reasons back to the worker once. A second reject turns the run into a proposal (`proposal.md` with both reviews), and its PR becomes a draft labelled `std:proposal`.
   A worker runs on the login of its `profile`. With `auth: api_key` it and its reviewer use `ANTHROPIC_API_KEY` instead, and that key's account pays; everything the worker runs can read the key, so this is for a machine made for one run. Neither stands in for the other: without the key such a run is refused. With `--hand-over` nothing is fetched from the origin, except where the repo keeps files in Git LFS: those are downloaded when the worktree is made, unless the checkout has them.
6. **A cost cap.** The worker's `max_cost_usd` (default $10) is the most a run may cost: the worker, its reviews and every round of them together. 60% of it is the worker's; its reviews and AI-judged checks share the rest (`review.share`, 0.4), the checks at most a tenth of the cap. A call holds $0.02 on Haiku, 5 times that on Sonnet and 10 on Opus (`STANDARDS_AI_CALL_USD`), so an item judged by AI takes a cap of at least ten times that: a smaller one is refused before the run starts. Before a fix, the runner checks its items once, with as much again for their judges, beside the cap. No round starts unless half of what the first one cost the worker still fits in its part, and a review like the last one in the rest. A run that ends there says so in `max_cost_reached`, and `spent` has what each round cost. Claude Code looks at its limit between two answers, so a run can end over the cap by one answer. A part that never said what it cost is in `uncounted_usd`, with the most it can have been. `standards review <run>` is started by a person and is apart from the cap.

A run records `mode`, `base_sha`, `context`, `reviews`, `outcome` (`accepted`, `unreviewed`, `rejected` or `proposal`) and `proposal`. `standards status` reads the runs into the cells:
- `pass-unreviewed`: the check passes, but the merged change was never accepted;
- `rejected`;
- `proposal`.

How a cell counts in "X of Y met":
- **met (X and Y):** `pass`, and `pass-unreviewed`;
- **not met (Y only):** `fail`, with or without `rejected` or `proposal`;
- **neither:** `manual` (a person must look: listed under "needs a manual review"), `error` (couldn't measure; `reason: budget` when the daily AI budget is spent), `na`, a waived cell, and what isn't checked against the item as it is now: `pass-older`, `stale` and `unchecked`, until it is checked again.

A pass saved under an item's alias at the same check version counts as a pass: a move or an `editorial` change keeps it. A `manual` result never blocks the items that `requires` it; they note the review they rest on (`rests_on_manual`).

`standards review <run>` reviews a run's diff again while its worktree exists.
