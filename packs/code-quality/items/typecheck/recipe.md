## Done when
The check passes on the PR's branch: `tsc --noEmit -p <tsconfig>` exits 0 for every tsconfig of the repo on a fresh install of the committed code, those tsconfigs check at least 9 of 10 tracked TypeScript files, and lint, tests and build still pass.

## Make what is missing
- **Errors:** the evidence names the first as `file:line TSxxxx message`; run `tsc --noEmit -p <tsconfig>` to see them all, and fix the types at their source: a wrong prop, a missing null check, an outdated call after a dependency upgrade.
- **A tsconfig that checks nothing or too little:** `include` the source folders (`src`, `app`, the workspace's own code), and exclude only generated output. A solution-style root (`files: []`) needs `references` to the projects that do check the code.
- **Generated types** (Payload's `payload-types.ts`, Next's route types, a GraphQL codegen) missing on a fresh clone: commit them, as the repo already does for the others, or generate them before tsc in the `typecheck` script and in CI.
- **A `typecheck` script:** keep or add `"typecheck": "tsc --noEmit"` (Next.js: `"next typegen && tsc --noEmit"`), so people and CI run what the check runs.
- **Errors only in a dependency's types:** `skipLibCheck: true`, or upgrade the `@types/*` package that disagrees.

## Stacks
- **Next.js:** `next build` skips type errors with `typescript.ignoreBuildErrors`; this check doesn't.
- **Monorepo:** each workspace package with a tsconfig is checked; a package typed from its build (`exports` → `dist/*.d.ts`) gets the repo's `build` run first.

## Hand off only when
Never: the errors and their fixes are in the repo.

## Owning layer
The site's repo: the code tsc flags and the tsconfigs. Not `node_modules`, not the CI workflow, not other repos.

## Forbidden shortcuts
- A `typecheck` script that is `true` or `echo ok` (the check never runs it).
- `include: []`, `files: []` without references, or an `include` narrowed to the files that already pass.
- `// @ts-nocheck`, or `// @ts-ignore` / `// @ts-expect-error` / `as any` on the failing lines without a linked reason.
- `strict: false` or single strict flags turned off to make the errors disappear.
- Moving failing files under an excluded folder (`generated/`, `fixtures/`) to hide them.

## Don't
- Don't turn on `typescript.ignoreBuildErrors` or similar.
- Don't mix the type fixes with unrelated refactors.
