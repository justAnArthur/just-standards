## Done when
The check passes on the PR's branch: the repo's linter (ESLint with its config, or Biome), run directly on a fresh install of the committed code, lints at least 9 of 10 tracked source files with a real rule set (a recommended preset, and eslint-config-next in a Next.js app) and reports no error; typecheck, tests and build still pass.

## Make what is missing
- **No linter config:** add the one `AGENTS.md` or the stack names; else ESLint's flat config on `@eslint/js` recommended and `typescript-eslint` recommended (`eslint.config.mjs`), or `biome.json` with the recommended rules. Add `eslint`/`@biomejs/biome` to devDependencies and a `lint` script that runs it (`eslint .`, `biome check`), so people and CI run what the check runs.
- **Errors:** the evidence names the first as `file:line message (rule)`; run the linter to see them all. Fix the code, not the rules: an unused variable is removed, a hook's dependency added (or the effect restructured), an `any` typed.
- **Autofix first:** `eslint . --fix` or `biome check --write`; review the diff, commit it apart from hand fixes.
- **Source left out:** narrow the ignores to generated folders only (`.next/`, `dist/`, `out/`, `payload-types.ts`, `importMap.js`, `next-env.d.ts`), and make sure the config's `files` patterns cover `.ts`/`.tsx` (typescript-eslint's presets do).
- **Too few rules on:** build the config on the recommended presets; keep the repo's own rules after them.
- **Next.js without Next's rules:** `eslint-config-next` at the same version as `next`; spread `eslint-config-next/core-web-vitals` (and `/typescript`) first in the flat config. In a monorepo, a shared config package that builds on it is fine.
- **`.eslintrc`:** ESLint 10 reads only flat config; migrate with `npx @eslint/migrate-config .eslintrc.json`.

## Stacks
- **Next.js 16:** `next lint` is gone; `eslint .` with the flat config `eslint-config-next` exports.
- **Biome:** its `next` and `react` domains turn on by themselves when `next` is a dependency.
- **Monorepo:** the asset's folder is linted with the nearest config up from it; fix in the workspace the error names.

## Hand off only when
Never: the errors and the fixes are in the repo.

## Owning layer
The site's repo: its lint config (or the monorepo's shared config package) and the code the linter flags. Not the presets in `node_modules`, not the CI workflow (a CI job doesn't make the check pass), not other repos.

## Forbidden shortcuts
- A `lint` script that is `true`, `echo ok` or ends in `|| true` (the check never runs it; don't add one as the "fix").
- An ignore pattern covering the source (`src/**`, `app/**`, `**/*.ts`) or a `files` pattern that matches nothing.
- A config with every rule `off`, or the presets removed so that only a few rules remain.
- `/* eslint-disable */` at the top of the failing files, or `biome-ignore-all`.
- Errors turned into warnings (`'warn'`) instead of being fixed.

## Don't
- Don't mix a mass reformat with behaviour changes in one commit.
- Don't loosen another item's rules (`build/lint-rules`) to get this one green.
