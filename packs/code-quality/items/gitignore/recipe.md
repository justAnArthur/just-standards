## Done when
The check passes on the PR's branch: the repo's `.gitignore` ignores env files (`.env`, `.env.local`, `.env.production`; the example stays tracked), `node_modules/` and each app's build output, at the root and in every app folder, and nothing under `node_modules/` or `.next/` is tracked any more.

## Make what is missing
- **Start from the root `.gitignore`:** the github/gitignore template for the main language, plus `.env*` with `!.env.example`, `node_modules/`, the build output (`.next/`, `out/`, `dist/`, `build/` as the apps use them), `.DS_Store`, `.idea/`. Patterns without a leading slash match in every folder, so one root file covers a monorepo's apps.
- **Untrack what is now ignored:** `git rm -r --cached node_modules .next` (or the folders the evidence names). Never delete the working copies.
- **An env file that was tracked:** that is `security-source/tracked-secrets`; untrack it there and name the secrets to rotate.

## Hand off only when
Never: the ignore rules and the untracking are all in the repo.

## Owning layer
The site's repo: its root `.gitignore` (and an app's own `.gitignore` only where the app needs something the others don't). Not the developer's global excludes (`core.excludesFile`), which the check ignores and other clones don't have.

## Forbidden shortcuts
- Ignoring only the exact paths the check probes (`/.env`, `/.env.local`) instead of the pattern (`.env*`).
- A rule in `.git/info/exclude` or a global excludes file: it isn't in the repo.
- `*` with a few `!` exceptions, which ignores new source files too.
- Deleting the tracked `node_modules/` or build output from disk instead of untracking it with `--cached`.

## Don't
- Don't untrack deliverables that belong in the repo (documents, data files a build reads).
- Don't ignore lockfiles.
