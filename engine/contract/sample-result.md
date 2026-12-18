# The scan result contract (v1)

`sample-result.json` is a real scan of `https://justanarthur.github.io/just-agents/` (the owner's own site), taken 2026-12-12 with the
packs on `feat/standard-model`, limited to the items a free scan runs (`runs_on: anonymous`). It is frozen: the website's designs are built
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
  - `budget`: an AI-judged item paused because the AI budget is spent; the checker's limit, not the site.
  - `refused`: the host refused the checker instead of answering for the page: a 401, 403 or 429, a firewall's bot challenge,
    or a deployment behind Vercel's sign-in.
  - `unavailable`: the site didn't serve the page: no answer to a request (a network error, a timeout, a name that doesn't
    exist, endless redirects), a server error (5xx), or another error status that isn't a refusal.
  - `prerequisite`: something the check needs is missing on the checker's side (an asset's url, repo or checkout; a secret;
    Claude Code; a PageSpeed Insights key; an incomplete item, such as an AI-judged one without `cost: model`).
  - `error`: the check itself failed while measuring: it threw, a service it asks (GitHub, PageSpeed Insights, DNS over HTTPS)
    failed, or the AI judge's answer couldn't be relied on.
  - `time`: the scan's time limit (`--max-seconds`) ran out before the check finished; the checker's limit, not the site, and
    not a check that broke. Only a scan given a limit has it.
  No reason is given for the checker's own private-address guard refusing a request, a temporary failure of our resolver, or
  a page that never loaded for a cause the engine can't tell. A host that validates strictly (unknown keys refused) adds the
  optional key before it upgrades to an engine that emits it (engine/sdk/CHANGELOG.md).
- `site_timing` (additive to v1, optional): how the site answered the scan, as the scan timed it, so a host can tell a slow
  site, or one that stopped answering, from the scan's own time limit when it ran out. `requests`: the checker's own
  requests to the scanned page's host, `answered` with their `median_ms` from sending to the response's headers (never the
  wait in the scan's queue), `timed_out`, those with no response within 20 s (our address lookup and redirects to other
  hosts included, so no proof of the site's slowness alone), and `dropped`, those whose connection was closed or reset.
  `page_loads`: the browser's loads of that host's pages, `loaded` with their `median_ms` to the load event (which waits
  for third parties too), `timed_out`, those that didn't reach it in 30 s, and `dropped`, as for requests. A median is
  absent when nothing was timed. What the scan's own time limit cut short, and what the private-address guard refused, is
  in none of them. A refused connection counts as dropped only with the guard's proxy off. `SiteTiming` in
  `just-standards/schema` is its zod schema; this sample predates it.
- `not_applicable`: items that don't apply to this site, with the reason.
- `states`: the words to show for each state. Never "compliant", "certified" or "guaranteed".

This scan happens to have no `manual` or `couldnt_measure` finding; designs must still show both states.
