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
- `not_applicable`: items that don't apply to this site, with the reason.
- `states`: the words to show for each state. Never "compliant", "certified" or "guaranteed".

This scan happens to have no `manual` or `couldnt_measure` finding; designs must still show both states.
