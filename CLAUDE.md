# just-standards

Standards as packs of checks and recipes, a CLI that checks a business's assets against them, and Claude Code as the fixer. The domain's words are in [GLOSSARY.md](GLOSSARY.md); how to write a pack is in [packs/README.md](packs/README.md).

## Commands

```bash
bun install
```

```bash
bun engine/cli/standards.ts validate
```

```bash
bun run check
```

```bash
bun run lint
```

```bash
bun run format
```

```bash
bun run test
```

Tests run only through `bun run test [paths]` (`engine/core/env/test-run.ts`): a temporary HOME and git config, no network but this machine, no Claude Code of yours; a bare `bun test` is refused. There is no build for the engine: Bun runs the TypeScript. The runner in `apps/runner` is a Bun workspace (`bun --cwd apps/runner run test`, `bun --cwd apps/runner check`).

This repo is the open part: what users run (the CLI and check runner, the SDK and pack format, the packs, local fix runs, the runner). The hosted product (the web app, the free scan service, hosted runs, the deploy gate) is private and consumes this repo only through the published `just-standards` package and its exports; what it needs from the engine is exported here, never copied there.

## Layout

```text
engine/cli/standards.ts the CLI: parses arguments and calls the modules below through their index.ts
engine/core/workspace/  the model: schema, loading a workspace and its packs and pack sources, writing config
engine/core/checks/     running a check: context, expectations, cells and status; kinds/ (one runner per check kind), web/ (browser, crawl, HTML, consent, trackers)
engine/core/checks/journey/ an agent's walk of a scanned site toward one task, the program confirming what it found
engine/core/guard/      the private-address guard: which URLs and addresses a check (or a scan a host starts) may reach
engine/core/catalog/    validating and watching packs: recipes, self-contained imports, cited sources
engine/core/report/     the v1 scan result as data: its shape, order and counts, and results of several scans joined into one (just-standards/report); no Bun, no files
engine/core/fix/        fix runs: prompt, Claude Code process, runs, PR labels, preview checks, the MCP finish tool
engine/core/sites/      what may be changed on a customer's site: rules that this side and the Norma plugin in WordPress ask alike, each with its cases (just-standards/sites); no Bun, no files
engine/core/install/    installing a checked repo's dependencies so that none of its settings is given a token (just-standards/install)
engine/core/shell/      running programs: run, gh, reading process output
engine/core/judge/      running claude -p as a judge: a schema, read-only tools or none, the checkout's settings shut out
engine/core/secrets/    what is a secret: a credential by its issuer's format, a URL's password, a blank to fill (just-standards/sdk/secrets)
engine/core/shortcuts/  the shortcut review of a pull request: taxonomy, diff grounding, what the judges are shown (git objects, never a checkout; they get no tools), finder and refuter, report, and the bench that scores it against known shortcuts
engine/contract/        the frozen v1 result of `standards scan --json` (sample-result.json, its rules in .md), exported as just-standards/contract/*
engine/sdk/             the public API packs import as just-standards/sdk: web/ (pages, links, text, images), code/ (checkouts, Next.js, Payload, npm); testing/ holds fixtures for pack tests; package.json exports each by its subpath
packs/<pack>/           the built-in, generic packs: pack.yml, notes.md, items/<item>/{item.yml, recipe.md, check.ts, check.test.ts}
apps/runner/            just-standards-runner: connects a user's machine to the hosted app and runs its fixes and check runs there with the user's Claude Code
.github/                workflows, the banner
```

## Rules

- A module is entered through its `index.ts`. Import `engine/core/checks/index.ts`, not `engine/core/checks/kinds/http.ts`, from outside `engine/core/checks`. Dependencies point one way: `fix` and `catalog` use `checks`, `checks` uses `workspace` and `guard`, all may use `shell`.
- Design notes and plans stay out of git (`docs/` is ignored); what the code needs explained lives next to it.
- Ready-made before our own. Before writing something that drives a browser, runs an agent, parses a format or talks to another system, name the existing tool, MCP server or installed dependency that does it, and use it (in a pack, through `just-standards/sdk`). Own code is only for what none of them does, and the pull request says which were tried and why they fall short. A new kind of thing of our own (a plugin, an agent loop, a proxy, a package) needs the owner's yes before it is written, not after.
- The environment is read only through `env()` (`engine/core/env`, `just-standards/sdk` for packs): one zod schema with every variable and its default.
- In-page code (functions handed to `page.evaluate`) is typed with the DOM facade in `engine/core/checks/web/dom.ts` (`just-standards/sdk/dom`), never `any`: the DOM lib would clash with Bun's types.
- A pack imports only `just-standards/sdk` and its own files; `standards validate` fails anything else.
- A change to `engine/core/shortcuts/` (taxonomy, prompts, grounding) or its models runs `bun engine/cli/standards.ts review-pr bench <cases.yml> --max-run-usd <usd> --json` before it merges, and says the score in the PR (never the cases: they name real, often private, pull requests and stay out of this repo): every must found, and blocking findings on at most one in ten clean PRs.
- The `architecture` pack checks this repo too (`module-layout`, `module-seams`, `domain-glossary`): keep them passing.
- Commits are Conventional Commits with a scope (`feat(packs):`, `fix(core):`), see `.github/AGENTS.md`; the release workflow reads them.

## Root-cause fixes, never workarounds

- Fix a problem where it's caused, not where it shows. A workaround that only makes a symptom or a check go away is not a fix.
- Fix it in the layer that owns it: a helper packs need goes into `engine/sdk`, a bug in running checks into `engine/core/checks`, a schema change into `engine/core/workspace`. Release it, then upgrade the pack sources that use it. Never copy or fork engine or SDK code into a pack.
- An SDK or engine change keeps its public API and behaviour identical (`just-standards/sdk` exports, check results, `standards status` output); prove it with before/after.
- Fail closed: no silent config fallbacks and no empty secret defaults in the `env()` schema. A check that can't measure reports an error, never a pass; a migration or fix run that can't do its work throws.
- No silencing: no bare `eslint-disable`/`biome-ignore`, `@ts-expect-error` or `as any`, no waivers, skipped items or loosened expectations just to get green.
- Don't tune for the metric; fix what it measures. A check passes because the asset meets the standard, never because the check special-cases it.
- Previews and sandboxes never touch production data or storage; GitHub and Claude tokens are scoped to the run; TLS is verified.
- If the right fix is bigger or elsewhere, propose it first. If a temporary shortcut is unavoidable, name it and open an issue to remove it.
- Every PR gets an independent review against these rules before merge.

The `integrity` pack ([justAnArthur/standards-justanarthur](https://github.com/justAnArthur/standards-justanarthur)) checks several of these automatically.

@.github/AGENTS.md
