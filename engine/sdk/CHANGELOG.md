# just-standards/sdk changelog

What changed for pack authors, newest first. The SDK ships in the `just-standards` package; its version is the package's.

## Next minor

- **New helpers** (additive; every existing export is unchanged):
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
