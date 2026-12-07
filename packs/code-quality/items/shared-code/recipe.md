## Done when
The check passes on the PR's branch: no file imports another workspace package (or a folder outside its own package) by relative path, no helper is copied whole between packages, and every former importer depends on the shared package by name in its `package.json`; typecheck, lint, tests and build still pass.

## Make what is missing
This item proposes; a person decides where the shared code goes. The proposal, per finding:
1. **A cross-package import:** name the code it reaches for, and the package that should own it: an existing `packages/*` workspace when one fits, else a new one (`packages/<name>` with `package.json` `name`, `exports`, and the workspace dependency `"<name>": "workspace:*"` in each app).
2. **A copied helper:** the copies, the one to keep (the most tested), and the package it moves to.
3. **The steps:** move the file, export it from the package, replace the imports by the package name, add the dependency, delete the copies.

## Stacks
- **Next.js apps:** a workspace package that ships TypeScript source needs `transpilePackages: ['<name>']` in each app's `next.config`.
- **Bun / pnpm / npm workspaces:** `workspace:*` ranges; the root `package.json` `workspaces` (or `pnpm-workspace.yaml`) must list `packages/*`.

## Hand off only when
Always: the proposal goes to a person, who decides the package boundaries.

## Owning layer
The monorepo: its `packages/*` workspaces and the apps' `package.json` files. Code shared across repos belongs in the shared toolkit's repo, not copied into this one. Don't move app code into the UI library unless it is UI.

## Forbidden shortcuts
- A tsconfig `paths` alias (`@b/*` → `../b/src/*`) that hides the same cross-app import behind a name.
- A symlink from one app into another.
- Changing one copy slightly (a comment, a renamed variable) so the files are no longer identical.
- Moving the shared code to a root folder that no package declares, imported by `../../shared`.

## Don't
- Don't create a package per function: group by what changes together.
- Don't mix the move with behaviour changes.
