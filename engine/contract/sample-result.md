# The scan result contract (v1)

`sample-result.json` is a real scan of `https://justanarthur.github.io/just-agents/` (the owner's own site), taken 2026-12-12 with the
packs on `feat/standard-model`, limited to the items a free scan runs (`runs_on: anonymous`). It is frozen but for the keys added since (`site_timing`, `crawl`, `pages`): the website's designs are built
from it, and `standards scan <url> --json` (row 7) outputs exactly this shape.

- `url`, `checked_at`, `standard.version` and `standard.label`: "checked against just-standards v1 on {date}" (fixed until releases, row 4).
- `jurisdiction`: what was applied (`eu` only until national checks are switched on), how sure (`confident` or `unclear`), and every signal
  with what it was read as.
- `summary` and `areas`: per area, `met` of `of` (X of Y). Y counts met and not met only; `manual`, `couldnt_measure` and not-applicable
  items are counted apart. Areas come in this order: Lawful, Found, Fast, Safe, Usable, Trustworthy, Converts, Built well.
- `findings`: sorted by area, then not met, couldn't measure, needs a manual review, met; must-haves first. Each has `item`, `title`,
  `area`, `severity` (must, should, nice), `state` (`met`, `not_met`, `manual`, `couldnt_measure`), `evidence` (quoted from the site),
  `basis` (typed sources, or a practice with its why) and, when not met, `fix_prompt` (the text to paste into a coding agent).
- `reason` (additive to v1, optional): on a `couldnt_measure` finding, why it couldn't be measured, where the engine knows; absent
  on every other finding and when the cause is unknown, so a v1 reader that ignores unknown keys keeps working. Hosts read it
  instead of the evidence's wording. `CouldntMeasureReason` in `just-standards/schema` is its zod enum:
  - `budget`: an AI-judged item paused because the AI budget is spent, or any check the scan was told to leave out (`--without`): a host knows
    those by the list it gave. The checker's limit, not the site. Joined with an earlier result, it is that check's newest one and takes the
    place of what was measured before, as every couldn't-measure does.
  - `refused`: the host refused the checker instead of answering for the page: a 401, 403, 429, 454, 455 or 466, a firewall's
    bot challenge, on the home page (or on any page once the home page was refused) a 405 or 406, or a deployment behind
    Vercel's sign-in.
  - `unavailable`: the site didn't serve the page: no answer to a request (a network error, a timeout, a name that doesn't
    exist, endless redirects), a server error (5xx), or another error status that isn't a refusal (400, 402, 404, 410, 451 and the like).
    This and `refused` are also said of a check whose service (PageSpeed Insights, Observatory) wasn't asked, because the
    checker's own request ended so and hosts are to be left alone (`--excluded-hosts`): where the service would be led isn't known then.
  - `prerequisite`: something the check needs is missing on the checker's side (an asset's url, repo or checkout; a secret;
    Claude Code; a PageSpeed Insights key; an incomplete item, such as an AI-judged one without `cost: model`).
  - `error`: the check itself failed while measuring: it threw, a service it asks (GitHub, PageSpeed Insights, DNS over HTTPS)
    failed, or the AI judge's answer couldn't be relied on. Where hosts are to be left alone, also a page that PageSpeed Insights wasn't
    asked for because the checker's own browser couldn't see it to its end, or it never stopped loading there.
  - `time`: the scan's time limit (`--max-seconds`) ran out before the check finished; the checker's limit, not the site, and
    not a check that broke. Only a scan given a limit has it.
  - `excluded`: the check would have had to read a host the checker was told to leave alone (`--excluded-hosts`): the scanned page
    leads there, or a page the check opens in a browser asks it for something. The checker asked nothing of that host. The evidence is always the same sentence, and names no host.
    Only a scan given such hosts has it. Upgrade step: a reader whose schema lists the reasons itself rejects such a scan's result until it
    knows `excluded`; add it before you pass `--excluded-hosts`.
    A page that moves there by a script or a meta refresh answers 200 itself: the checks that open it in a browser are `excluded`, and the
    ones that read only its HTML judge the page as served.
  No reason is given for the checker's own private-address guard refusing a request, a temporary failure of our resolver, or
  a page that never loaded for a cause the engine can't tell. A host that validates strictly (unknown keys refused) adds the
  optional key before it upgrades to an engine that emits it (engine/sdk/CHANGELOG.md).
- `answer` (additive to v1, optional): only on a finding whose check judged the home page's answer itself
  (`ai-visibility/reachable`): `{ status, refusal }`, the HTTP status the host answered, and whether that is a refusal hosts are
  known to give (401, 403, 405, 406, 429, 454, 455, 466 or a firewall's challenge) rather than the site's own error. Absent on
  every other finding, so a v1 reader that ignores unknown keys keeps working. A host that validates strictly (unknown keys
  refused) adds the optional key before it upgrades to an engine that emits it (engine/sdk/CHANGELOG.md).
- `site_timing` (additive to v1, optional): how the site answered the scan, as the scan timed it, so a host can tell a slow
  site, or one that stopped answering, from the scan's own time limit when it ran out. `requests`: the checker's own
  requests to the scanned page's host, `answered` with their `median_ms` from sending to the response's headers (never the
  wait in the scan's queue), `timed_out`, those with no response within 20 s (our address lookup and redirects to other
  hosts included, so no proof of the site's slowness alone), and `dropped`, those whose connection was closed or reset.
  `page_loads`: the browser's loads of that host's pages, `loaded` with their `median_ms` to the load event (which waits
  for third parties too), `timed_out`, those that didn't reach it in 30 s, and `dropped`, as for requests. A median is
  absent when nothing was timed. What the scan's own time limit cut short, and what the private-address guard refused, is
  in none of them. A refused connection counts as dropped only with the guard's proxy off. `SiteTiming` in
  `just-standards/schema` is its zod schema. It is the timing of that one scan, of whatever it ran, a partial one's
  too; a result joined from several (`joinResults`) has none, as no one scan timed what it holds.
- `coverage` (additive to v1, optional): only on a result that isn't one full scan: a partial scan's (`--item`, `--interval`), a full one's asked
  to say it (`--coverage`), and one joined from several (`joinResults` in `just-standards/report`). A plain full scan's result never has it. `Coverage` in `just-standards/report`
  is its zod schema:
  - `items`: every item with a result here, the not applicable ones included, by key: `checked_at`, the item's `version` then (absent
    for one from a full scan's result, which doesn't say) and `needs_owner` for one that ran because the site's owner agreed to it.
  - `not_checked`: the rest of the standard, in no count and no list: `item`, `title`, `area`, `severity`, `version`, `interval` (how
    often it is re-checked), `needs_owner` (it runs only when named, with the owner's agreement), and in a joined result `changed`:
    it was checked, but its check has changed since, so that result no longer counts.
- `crawl` (additive to v1, optional): the pages the scan read, `{ limit, pages }`, `limit` being the most it reads. It is the crawl that most checks
  share; a few read a smaller sample of their own. `Crawl` in `just-standards/schema` is its zod schema. The first is the page the crawl starts at, `via: "home"`: the
  site's root, or for a scan of `/shop` the folder `/shop/`. Match it by `via`, not by the result's `url`. Each page has
  `url` (as asked for), `final` (where it ended, only where that is another address), `status` (0: no answer), `via` (`home`, `sitemap`, `link`),
  `from` and `title` (at most 200 characters; none for a firewall's page).
  - `from` is the `url` of the page in the list that links to it: the one with the fewest clicks from the home page, and of several the one that
    names it first. Absent for the home page and for a page that no page read links to. Pages that link only to one another hang on
    the first of them, which has no `from` either. A `url` is in the list once, so following `from` always ends.
  - A page that two addresses lead to is there once, under the first (a home page that leads to `/en`, which the sitemap lists too), and so are
    two whose addresses are the same once cut. A page that failed under one spelling and answered under another is two.
  - A page that refused the checker or failed stays in the list with its status. A home page that refuses it is a list of one.
    A page that wasn't asked for any more, after the site answered 429, isn't in it.
  - Absent when no check of the scan asked for that crawl, when the scan's time ended first, and in a joined result.
- `pages` and `pages_total` (additive to v1, optional): on a `not_met` finding whose check says so, the pages it holds something against, by
  the `url` they have in `crawl` (a page of a check's own smaller sample may not be there), those its evidence names first; at most 20.
  `pages_total` is there only when there are more, or alone when the pages of all findings together take over 32 KB. Both absent: the finding is
  about the whole site, or its check doesn't say yet.
- `links` and `links_total` (additive to v1, optional): on a `not_met` `seo/internal-links`, the links that lead to no page, `{ href, status, pages:
  [{ url, text }], pages_total }`: the whole address the link names (not where a redirect led), what it came to (0: no answer; for one that
  redirects ten times or in a loop, what the last request was answered), and the pages it stands on with its text there. At most 100 links of 20 pages each, 64 KB in all; `links_total` counts every
  one. A link that couldn't be judged (a 429, a refusal) isn't among them. `LinkProblem` in `just-standards/schema` is its zod schema. The
  finding has no `pages` of its own.
- In all of these an address has no fragment, name or password and is cut at 500 characters, the same way everywhere; titles and texts are on one
  line, without control characters. They are the site's words: show them as text. None of them costs the site a request.
  Only the final result has a finding's pages under the `url` that `crawl` has for them: a line of `--stream`, or what `onResult` gives while the
  scan runs, may name the same page by its other address.
- `journey` (additive to v1, optional): only on a scan asked for one (`--journey <dir>`, `journey` of `scan`), never in a joined result.
  After the checks, a model walks the site toward one task, `task`: `booking`, `price` or `contact`, the first of them the crawled pages
  show the site to have. It walks twice. It is in no count, list or exit code. `Journey` in `just-standards/schema` is its zod schema.
  - `state` `reached`: both runs ended at a text the program then found on a page the run was shown, `proof` (`url`, `text`). It means only
    that the program saw those words there. It is no promise that the price or the fact is right, and a page's words could have been written
    to be quoted.
  - `state` `stopped`: both runs stopped at the same thing and the program confirmed it. This is the only finding. `proof.kind`: `covered`
    (something lies over `control`; `asks_data` where it asks for the visitor's details), `status` (a page of the way answered `status`),
    `unchanged` (pressing `control` did nothing a visitor would see).
  - `state` `unclear`: nothing is said of the site. `reason`: `runs_differ` (the runs didn't end alike), `no_proof` (nothing the program
    could confirm), `request_refused` (the page wanted to send something, and nothing is sent), `refused` (the site turned the checker away),
    `page_moves` (the page changed by itself where it mattered), `time`, `budget`, `robots` (`robots.txt` keeps the way off limits, or couldn't be asked for),
    `error` (ours).
  - `state` `not_walked`: no finding and no walk to speak of. `reason`: `no_task` (no page shows one of the three), `no_crawl` (no check of
    the scan read the site), `budget` (no room for $0.40 of AI), `prerequisite` (no Claude Code, or not signed in), `time`, `refused`,
    `unavailable` (the home page wasn't served), `error` (ours, the folder that can't be written among them). `task` is absent where none
    was chosen.
  - `runs`: none where the walk was cut off with no time to write one down; else each run's `outcome`, time and `steps` (address, title, what was acted on, how it went, the picture's path). A step `refused` by
    `fence`, `guard` or `network` is ours, not the site's. `cost_usd` is what the model reported, `uncounted_usd` what it never reported,
    counted at its most.
  - What makes it safe without an account: the walk only reads. Only `GET` and `HEAD` are sent, no form is submitted or filled with a
    person's details, `robots.txt` is kept, and nothing is signed in to. A link a site acts on by being read is read, as a crawler would.
  - All its text is the site's: show it as text. Every query parameter of an address keeps its name and loses its value. It has no answer of
    the model, no typed word and no refused request.
  - The folder holds `<task>/<run>/` with a picture of each step and `steps.json`, which keeps more than v1 does. It is for looking into a
    result, not for showing to visitors.

  Upgrade step for a strict reader: add `journey: Journey.optional()` (from `just-standards/schema`) before you ask for one.
- `not_applicable`: items that don't apply to this site, with the reason.
- `states`: the words to show for each state. Never "compliant", "certified" or "guaranteed".

## A result that isn't one full scan

A partial scan has the same shape, with the findings of the items that ran; its label says "partly checked against just-standards v1 on
{date}". An item that decides another's result runs with it and is in the result too.

`joinResults(results)` makes one valid v1 result of several, of different dates, full or partial: each item's newest. The standard is the
newest result's: an item it no longer has is dropped; one nobody checked yet, or whose check has changed since, is in
`coverage.not_checked`. A full scan's result without `coverage` doesn't say which version of each check ran: its findings are kept
until checked again, have no `version` in `coverage.items`, and it can only be the oldest of those joined. A host that will join a full scan asks for it with `--coverage`. Then

- `checked_at` is the oldest date in the result, so nothing in it is older than it says. Each finding has its own `checked_at`, and
  `coverage.items` has every item's, the not applicable ones included.
- `standard.label` names both days when they differ ("checked against just-standards v1 between {date} and {date}"), and starts with
  "partly checked" while something isn't checked yet. Items that need the owner's agreement are no gap.
- `summary` and `areas` count the findings in the result, whatever their dates. What isn't checked yet is in no count.
- `jurisdiction` is the newest scan's that could read the home page.

Scans that overlap an upgrade of the engine: a result of an older version of a check never replaces one of a newer version, whichever
ended last, and the standard is that of the newest result no other has a newer version of a check than. Only an upgrade that adds or
removes items and changes no check can't be told this way: then the result that ended last decides.

`joinResults` throws `JoinError` for results it can't join: none, of different sites, of another contract or standard, that aren't of this shape, a full scan's without
`coverage` newer than one that has it, or with a date that can't be read. A date more than five minutes ahead of now (its second argument, the present when left out) is refused too: it would
win over every later scan until then.

Upgrade step for a strict reader: add `coverage: Coverage.optional()` (from `just-standards/report`) before you ask for a partial scan or
`--coverage`, or join results. Until then nothing changes: no plain full scan has the key. A reader that ignores unknown keys shows a joined result rightly, with
fewer items and the older date; it doesn't say which items are missing.

This scan happens to have no `manual` or `couldnt_measure` finding; designs must still show both states.
