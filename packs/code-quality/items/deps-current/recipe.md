## Done when
The check passes on the PR's branch: every direct dependency the lockfile pins is at most one major (0.x: one minor) behind npm's `latest`, no range is `latest`, `*` or a dist-tag, and the repo's typecheck, lint, tests and build pass with the new versions.

## Make what is missing
The evidence names each as `name installed → latest (package.json)`. One dependency (or one family: `@payloadcms/*`, `react` + `react-dom` + `@types/react`) per commit:
1. **Read the upgrade guide** of each major crossed (the package's CHANGELOG or migration guide), and its codemods (`npx @next/codemod`, `npx @eslint/migrate-config`).
2. **Raise the range** in the `package.json` that declares it to the newest major (or the one before it, if the newest isn't supported by a peer yet), and reinstall with the repo's package manager so the lockfile moves with it.
3. **Fix what the major breaks**, as the guide says, and run the typecheck, lint, tests and build.
4. **An unpinned range:** replace it with a caret range on the version the lockfile pins now (`"latest"` → `"^16.2.0"`).

## Stacks
- **Next.js:** `next`, `eslint-config-next` and `@next/*` move together; `react` and `react-dom` to the version Next asks for.
- **Payload:** every `@payloadcms/*` package moves to one version with `payload`.
- **Monorepo:** raise it in each workspace that declares it, or once in the catalog (`catalog:`) if the repo uses one.

## Hand off only when
The newest major changes the app's behaviour beyond what its tests cover (a framework major with a data migration, an auth library), or a peer dependency blocks it: name the package, the versions, and what blocks or changes.

## Owning layer
The repo that declares the dependency: its `package.json` files and the lockfile, plus the code the upgrade breaks. A dependency that a shared toolkit brings in is upgraded in the toolkit's repo and released first. Don't edit `node_modules`.

## Forbidden shortcuts
- Dropping the dependency from `package.json` while the code still imports it (it resolves through hoisting).
- A range raised in `package.json` without reinstalling, so the lockfile still pins the old version.
- `overrides`/`resolutions` that force the new version under a dependent that doesn't support it, without the upgrade work.
- Replacing a range with `latest`, `*` or a dist-tag (the check fails it).
- Moving the dependency to a git URL or a vendored copy so the registry isn't asked.

## Don't
- Don't regenerate the whole lockfile to move one package.
- Don't upgrade several unrelated majors in one commit.
