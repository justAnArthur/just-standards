## Done when
The check passes on the PR's branch: `AGENTS.md` (or `CLAUDE.md`) at the root shows, as commands in code, how to install, run, build, test and lint, one for each script `package.json` has, with the package manager the lockfile says; every command it names is a script, dependency, file, Makefile target or system tool of the repo, and each works as written.

## Make what is missing
Write it from the repo, not from memory:
- **Commands:** read `package.json` scripts, the lockfile (`bun.lock`, `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`), `Makefile`, `.github/workflows/*` and the Dockerfile. List install, dev, build, typecheck, lint and test, each as a fenced or inline command (`pnpm install`, `pnpm run dev`…). Run each one you list that needs no secret, and fix the line if it doesn't work.
- **Where things live:** one line per top-level folder that matters (routes, components, CMS config, content, scripts).
- **Rules of the house:** what the repo's config enforces (formatter, lint rules, commit style from `commitlint` or the history, branch and PR rules from the workflows), the env vars needed to run (point at `.env.example`).
- Keep `CLAUDE.md` as `@AGENTS.md` (Claude Code imports it), so both agents read one file.

## Stacks
- **Next.js:** dev server port, where `app/` is, `next.config` flags that matter (cacheComponents).
- **Payload + Next:** how to start the admin (`/admin`), migrate (`payload migrate`), seed, and regenerate types and the import map.
- **Monorepo:** the closest file wins (agents.md). The root `AGENTS.md` holds the shared rules and the workspace commands, and points to each app; an app either has its own `AGENTS.md` with its commands, or the root file names the app's folder and shows its commands (`pnpm --filter @acme/www dev`). Use the workspace root's package manager everywhere.

## Hand off only when
Never: everything needed is in the repo.

## Owning layer
The site's repo: the root `AGENTS.md` (with `CLAUDE.md` importing it), written from its `package.json`, lockfile, Makefile and workflows. Not a toolkit-owned `.github/AGENTS.md`, which its toolkit overwrites; and not the `package.json` scripts, which this item doesn't ask to change (except a missing script the doc rightly names, added with what it runs).

## Forbidden shortcuts
- Commands copied from a template that the repo doesn't have (`npm run test` with no test script, `npm` in a bun repo).
- Adding empty scripts (`"test": "true"`, `"e2e": "echo ok"`) to package.json so the doc's commands resolve.
- Listing commands only in prose or in a non-shell block to dodge the check.
- Moving the commands into an imported file only so they aren't resolved.

## Don't
- Don't list a command you didn't see in the repo or didn't run.
- Don't paste the README: say what an agent needs, briefly.
- Don't overwrite a toolkit-owned `.github/AGENTS.md`; write the root file.
