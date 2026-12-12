## Done when
The check passes on the PR's branch: every `package.json` that asks for registry packages installs from one committed lockfile (its folder's or the workspace root's), there is one package manager's lockfile per folder, and the lockfile pins every package the manifest beside it asks for; a frozen install (`npm ci`, `pnpm install --frozen-lockfile`, `bun install --frozen-lockfile`, `yarn install --immutable`) succeeds.

## Make what is missing
1. **Pick the package manager the repo already uses:** `packageManager` in the root `package.json`, the CI workflow's install step, `AGENTS.md`, the Dockerfile. Don't switch.
2. **No lockfile:** run that manager's install at the workspace root and commit the lockfile it writes. Check `.gitignore` doesn't ignore it.
3. **Two managers' lockfiles:** keep the one CI and the Dockerfile install from, delete the other, and say in `AGENTS.md` which manager to use.
4. **A stale lockfile** (it misses a package `package.json` asks for): run the install again so the lockfile catches up with `package.json`, then a frozen install to prove they agree.
5. Run the repo's typecheck, lint, tests and build.

## Stacks
- **Monorepo:** one lockfile at the workspace root; apps have none of their own unless they are installed on their own (then each has exactly one).
- **Bun:** commit `bun.lock` (text); an old `bun.lockb` is migrated by `bun install --save-text-lockfile`.

## Hand off only when
Never: everything needed is in the repo.

## Owning layer
The repo's workspace root: its `package.json` and the lockfile its package manager writes beside it (an app's own only when the app is installed on its own). Not the CI workflow, which installs from what is committed.

## Forbidden shortcuts
- A hand-written or copied lockfile that pins only the names the check reads (the manager's frozen install refuses it).
- Moving dependencies to `peerDependencies` or to a git URL so they need no pin.
- Deleting dependencies from `package.json` that the code imports, to shrink what the lockfile must pin.
- Ignoring `package.json` files by moving them under `examples/`, `fixtures/` or `vendor/`.

## Don't
- Don't regenerate a whole existing lockfile from scratch: it moves every version at once. Install, so only the missing entries change.
- Don't switch package managers in this change.
