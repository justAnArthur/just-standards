## Done when
The check passes on the PR's branch: the repo's ESLint config (or Biome config) sets `@typescript-eslint/no-explicit-any` and `no-empty` (without `allowEmptyCatch`) at error for every source file, the tsconfigs have `strict: true` (or `noImplicitAny: true`), no file switches them off, and the lint and typecheck still pass.

## Make what is missing
- **ESLint:** in the flat config, after the presets: `rules: { '@typescript-eslint/no-explicit-any': 'error', 'no-empty': ['error', { allowEmptyCatch: false }] }`. A JavaScript-only repo needs only `no-empty`.
- **Biome:** `"linter": { "rules": { "suspicious": { "noExplicitAny": "error", "noEmptyBlockStatements": "error" } } }`, and no `overrides` entry turning them down.
- **tsconfig:** `"strict": true` in the base tsconfig every project extends.
- **The errors they now raise:** give each `any` its real type (the library's exported type, `unknown` narrowed with a guard, a generic); make each empty `catch` handle the error (log it with context, rethrow, or return a typed failure). A `catch` that really must ignore an error says why: `catch { /* the file may not exist yet: created below */ }` is not empty.
- **File-wide disables and `@ts-nocheck`:** remove them and fix the file. A line disable keeps a reason: `// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK's callback type is any (issue link)`.

## Stacks
- **Next.js:** `eslint-config-next/typescript` brings typescript-eslint; add the two rules after it.
- **Monorepo:** set the rules in the shared config package every workspace extends, not per app.

## Hand off only when
Never: the config and the fixes are in the repo.

## Owning layer
The site's repo: its lint config (`eslint.config.*` or `biome.json`, or the shared config package of a monorepo) and its base tsconfig, plus the code the rules flag. Don't edit the presets in `node_modules`, and don't touch other repos.

## Forbidden shortcuts
- The rules set to error in the config, then turned off in an `overrides`/`files` block for the source folders.
- `/* eslint-disable */` or `/* eslint-disable @typescript-eslint/no-explicit-any */` at the top of the files that use `any`.
- `// eslint-disable-next-line` on each `any` without a `-- reason`, or with a reason that says nothing ("-- fix later").
- `// @ts-nocheck` on files with implicit `any`.
- `catch (e) { void e }` or `catch { /* */ }` to dodge `no-empty` while still swallowing the error.
- `any` renamed (`type Any = any`, `as unknown as X` everywhere) so the rule doesn't see it.

## Don't
- Don't loosen `strict` by turning single strict flags off (`strictNullChecks: false`) to compensate.
- Don't mix the type fixes with unrelated refactors.
