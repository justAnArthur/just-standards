# just-standards/sdk changelog

What changed for pack authors, newest first. The SDK ships in the `just-standards` package; its version is the package's.

## Next minor

- **`refusals: judge` on a browser check** (additive, `item.yml`): the visits of pages that refused the checker (401, 403,
  429) or that a firewall answered with a challenge go to the item's `script` as they came back, for an item whose finding
  is the refusal itself (`ai-visibility/reachable`). Left out (or `error`), such a page is couldn't measure, as before.
  `judge` needs a `script` and takes no `expect`: the schema refuses either, so `standards validate` does.
- **`firewallOf`, `challengedBy`, `challengeMarked`, `mitigation`, `bypassed`** from `just-standards/sdk/firewall`
  (additive), the engine's own: the firewall that says in a header of its own that it answered (Vercel's or Cloudflare's
  mitigation header, DataDome's challenge id, Sucuri's block; never a CDN's server header), the firewall that marked its
  answer a challenge, whether it did, the raw mitigation value, and whether requests to a URL carry its site's bypass
  secret. The engine's browser visit, HTTP checks and cloaking comparison read them; their results are unchanged.
- **`checkItem(key, url, { asset, wsDir })`** from `just-standards/sdk/testing/browser` (additive options): fields for the
  website asset (a `check_bypass` name) and the workspace whose `secrets.yml` holds its value.
- **`publicBody(url, html)`** from `just-standards/sdk/legal` (additive): whether a site is a public body's, and what
  says so: a host in a listed government zone (`gov.uk`, `gov.sk`, `gv.at`, `gouv.fr`, `gob.mx`, `go.jp`, `admin.ch`,
  `bund.de`, `europa.eu`, `.gov`, `.mil`), or its JSON-LD naming as who runs it only `GovernmentOrganization`s (the WebSite's or
  WebPage's publisher or copyright holder, else the organizations at the top level of its blocks; never what a page is
  `about`); undefined otherwise, and when they disagree.
- **`legalNames(text, brands?)`** (additive argument): a name in lower case before its legal form (`bergfex GmbH`)
  counts from the first of its words that is one of `brands` on (a generic host label such as `shop` or `app` is none);
  without them the result is unchanged. `Société anonyme`, `Société
  par actions simplifiée`, `Sociedad Anónima` and `Sociedad Limitada` are legal forms (behaviour change).
- **`companyIds` reads more register labels** (behaviour change): `Company ID`, `Company code`, `Company registration
  ID` and `code`, `Registered (company) number`, `Registry code`, `Registrikood`, `Business ID`, `Įmonės kodas` and
  `Firmenbuchnummer` (as `Firmenbuch`), as a sentence starts them, in Title Case or in capitals (never `Order ID No.`);
  an Austrian `FN` with its check letter (`293157p`), `RCS de Paris sous le n° …`, and a Czech IČO grouped `031 27 371`.
  No label's number counts after "order", "booking" or "your", or before "of your order". `lawful-eu/company` and
  `lawful-eu/privacy` read them.
- **`legalPages` picks the imprint by what names it** (the ranking is the engine's `rankedLegalLinks`; a link that
  says only "Legal", or a path `/legal`, names an imprint) (behaviour change): a link whose text names an imprint or legal
  notice (`Impressum`, `Legal notice`, `Mentions légales`, `Aviso legal`…), else one whose path ends in such a segment
  (`/imprint`, `/impressum.html`), else an about page by the link's whole text (`About us »`) or its last path segment
  (`/about-us`, `/o-nas.html`). It took
  the first link whose text or path held `about` or `impressum` anywhere: an article, `/impressum/autor-1`. `IMPRINT`
  is unchanged. `lawful-eu/company` and `lawful-de/dispute-resolution` read the imprint.
- **A refusal of the checker is couldn't measure, never not met** (behaviour change). `refused(status, headers?)` and
  `refusal(response)` from `just-standards/sdk/firewall` (additive): whether the host refused the checker (a 401, 403 or
  429, or an error a firewall marks as a challenge), and why, for the evidence. `challenged` is unchanged: it still
  names only a firewall's challenge or a 429. In the engine, the `browser`, `crawl` and `http` kinds and `follow` now
  report a refused page as `error` (a refused page of a sample leaves it, named in the evidence) where a plain 403 was
  `fail`; an `http` request whose item asks for that very status is still judged. Only a 429 or a challenge is asked once
  more after a backoff (`turnedAway`, unchanged): a plain 401 or 403 is the host's final answer.
- **`merged` in item.yml**, for an item that other items were merged into (not just moved): it lists those of its
  `aliases` that were other items (`merged: [code-quality/no-env, repo/no-env]` on `security-source/tracked-secrets`).
  They still resolve like any alias (results, `requires`, labels, `--item`, a pack that adopted them), but a waiver saved
  under one no longer waives the item (it waived a narrower check), and a pass saved under one never counts as the
  item's, even at the same version: the cell is checked, and `standards validate` names each such waiver as dropped. A
  merged key that isn't among the item's aliases fails loading. `standards workspace --json` lists them as `merged`,
  and the web app drops their waivers and switches-off when it renames stored keys.
- **`imagesOf` reads a `srcset` as the HTML standard does** (behaviour change): its first URL is no longer cut at the
  first comma, so a Cloudinary URL (`/upload/w_100,h_100/a.jpg 1x, …`) stays whole and `src` is that URL, not
  `/upload/w_100`. The packs that use it (`accessibility/alt-text`, `content/broken-images`, `sharing`) pass unchanged.
- **`srcsetUrls(srcset)`** from `just-standards/sdk/site` (additive): every URL a `srcset` names, by the standard's
  "parse a srcset attribute": candidates with no space after the comma, commas inside a URL kept, descriptors skipped
  (the first `)` ends a parenthesis).
- **New helpers** (additive; every existing export is unchanged):
  - `languageWords(text, a, b)` from `just-standards/sdk/language`: how many words of a text only `a` explains and how
    many only `b` does, by their common words the other doesn't share, every occurrence counted: the same evidence for
    both. It weighs how much of a page each language writes, where `detectLanguage` tells which reads clearest. Throws
    on a language the detector doesn't know. `detectLanguage` is unchanged.
  - `pngPixels(bytes)` and the type `Pixels` from `just-standards/sdk/image`: the RGBA pixels of an 8-bit RGB or RGBA
    PNG without interlace, as Chromium's screenshots are; throws on any other PNG.
  - `lookup(name, type)` and the type `DnsType` from `just-standards/sdk`: DNS records over DNS-over-HTTPS. A resolver
    that can't answer (SERVFAIL, REFUSED) throws instead of returning no records; the `dns` check kind reports it as
    `error`, not as a missing record.
  - `ownJsonLdNodes(html)`, `isNested(node)` and `NESTED` from `just-standards/sdk/text`: the page's own JSON-LD
    nodes (top level, `@graph`, `mainEntity`), and how to tell a node `jsonLdNodes` found nested.
  - `fakeJudge(...answers)` from `just-standards/sdk/testing/judge`: a stand-in for the AI judge in tests.
  - `site(...).ctx(path, item)` takes the item's fields a check reads, such as `{ cost: 'model' }`.
  - `just-standards/sdk/lockfiles`: the exact versions a lockfile pins (`parseLockfile`, `readLockfile`, `lockfilesFor`,
    `lockfilesOf`, `LOCKFILES`, `markDev`) and the package.json files that ask for them (`manifestsOf`,
    `productionRoots`, `NESTED_SKIP`), read without installing anything. Moved from the code-quality pack, as the
    security-source pack reads lockfiles too.
  - `perPayloadAppOrNa(ctx, each)`, the type `Applies` and `callArgs(code, name)` from `just-standards/sdk/payload`:
    `perPayloadApp` where an app may not apply (`na` when none does, never a pass), and the `{…}` argument of each call
    to a function. Moved from the payload pack, as the security-source pack's `secret` uses them too.
- **`manual`, a fifth result state.** A check may return `{ state: 'manual', evidence }` when automation can't decide;
  the evidence says what a person must look at. It counts in neither X nor Y, never blocks the items that `requires` it,
  and a fix run doesn't send its worker back for it. Code that switches over `Outcome['state']` exhaustively needs a
  `manual` case.
- **`Outcome.reason`.** `budget` on an `error` when the daily AI budget is spent ("AI checks paused today"),
  `jurisdiction` on an `na` when the item's jurisdiction wasn't detected on the site.
- **`ai()` refuses an item without `cost: model`** and, on an anonymous scan, checks the daily AI budget before it calls
  the model.
- **The private-address guard.** `get`, `timed` and the browser refuse hosts that are, or resolve to, private,
  loopback, link-local, CGNAT or reserved addresses, on every redirect hop. Tests that serve fixtures on `localhost`
  set `STANDARDS_PRIVATE_HOSTS=*` (this repo does it in its bunfig.toml test preload); importing the testing helpers
  never switches the guard off.
