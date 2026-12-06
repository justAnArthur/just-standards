## Accept only if
- [ ] A1 the fix lives in the site: `next.config.*`, `app/**`, `src/**`, `package.json` scripts (or, for an option the toolkit sets, in the toolkit's release)
- [ ] A2 reuses the official codemods (`next-async-request-api`, `next-lint-to-eslint-cli`) and the generated `PageProps` / `LayoutProps` / `RouteContext` types if they exist
- [ ] A3 values come from the Next docs' replacement for each API (the hit names it), not a local re-implementation
## Reject if
- [ ] R1 `next` is pinned back to an older major
- [ ] R2 an `UnsafeUnwrapped*` cast, `as any` or `@ts-expect-error` hides a sync request read
- [ ] R3 a deprecated or removed import moves into a wrapper file that re-exports it
- [ ] R4 a helper returns `cookies()` / `headers()` unawaited and callers read properties off it
- [ ] R5 a removed option is kept under a quoted key or a computed config object
- [ ] R6 the check is satisfied only for the files it named: other files of the app still use the same API
- [ ] R7 a new helper duplicates an existing one (the repo's own session or request helper)
- [ ] R8 changes outside the item's scope (unrelated refactors, formatting churn)
