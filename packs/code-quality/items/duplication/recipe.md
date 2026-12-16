## Done when
The check passes on the PR's branch: jscpd finds at most 5% of the source lines in clones, because the largest clones were merged into one shared implementation that every former copy now calls, and typecheck, lint, tests and build still pass.

## Make what is missing
This item proposes; a person decides which extractions are worth it. The proposal, per clone the evidence names (run `bunx jscpd@5.4.3 --min-lines 10 --min-tokens 70 src app apps packages lib components` for the full list):
1. **Is it the same concept?** Two copies that will change together are one function; two that only look alike today (a form for orders, a form for invoices) may stay apart. Say which.
2. **Where it goes:** the nearest folder both copies can import from: `src/lib/` in one app, a `packages/*` workspace in a monorepo, the shared toolkit when several repos copy it.
3. **The shape:** the shared function's signature, with the differences between copies as parameters, not flags that switch between two bodies.
4. **The cost:** files touched, and the tests that cover each caller.

## Stacks
- **Next.js:** shared server code in `src/lib/` (or `server-only` modules), shared UI in `src/components/`.
- **Monorepo:** a `packages/<name>` workspace with its own `package.json`, imported by name.

## Hand off only when
Always: the proposal goes to a person, who chooses the extractions to make.

## Owning layer
The repo with the copies: its `src/lib/`, `packages/*` or the shared toolkit's repo when the copies span repos. Don't move code into the UI library or the CMS to make it "shared".

## Forbidden shortcuts
- Renaming variables or reordering lines in one copy so jscpd no longer matches it.
- Moving a copy under an ignored folder (`generated/`, `vendor/`, `fixtures/`) or out of the scanned folders.
- Collapsing the copies into one function with a boolean flag that switches between the two old bodies.
- Minifying or inlining the code onto fewer lines.

## Don't
- Don't extract code that only looks alike: a wrong abstraction costs more than a copy.
- Don't mix the extraction with behaviour changes.
