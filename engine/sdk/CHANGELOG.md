# just-standards/sdk changelog

What changed for pack authors, newest first. The SDK ships in the `just-standards` package; its version is the package's.

## Next minor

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
