<a href="https://github.com/justAnArthur/just-standards"><img src=".github/banner.svg" alt="One standard for everything I run: each business adopts packs of standards, every asset is checked against them, and a red cell goes to Claude Code as a pull request." width="100%"></a>

# just-standards

Standards, written as packs. Each standard in a pack is a check that measures it and a recipe that fixes it. A business adopts packs. Every asset it owns (a website, a web app, a repo) is checked against them, and a failing cell goes to Claude Code, which comes back with a pull request.

**Status:** the CLI and its packs work; a failing cell goes to a Claude Code fix run that ends in a pull request.

**Hosted:** [just-standards](https://just-standards.vercel.app) runs this engine for you: a free scan of any URL, the grid of every asset against its packs, a scheduled watch and fixes as pull requests. The hosted app is not in this repo; it uses the published `just-standards` package like any other host. Everything you run yourself (the CLI, the packs, the SDK, local fix runs, [`just-standards-runner`](apps/runner)) is here, MIT.

```text
engine/cli/            the `standards` CLI
engine/core/workspace/ the model: schema, loading a workspace, its packs and pack sources (`packs.yml`), writing config
engine/core/checks/    running checks: context, expectations, cells and status; kinds/ (http, crawl, dns, psi, browser, repo, github, script, ai), web/ (browser, crawl, HTML, consent, trackers)
engine/core/catalog/   validating and watching packs: recipes, self-contained imports, cited sources
engine/core/report/    the v1 scan result as data, and several results joined into one
engine/core/fix/       fix runs: prompts, the Claude Code process, runs, PR labels, preview checks, the MCP finish tool
engine/core/shell/     running programs
engine/contract/       the frozen v1 scan result: sample-result.json and its rules
engine/sdk/            the API packs import (`just-standards/sdk`, `just-standards/sdk/<lib>`, `just-standards/sdk/testing/<fixture>`)
apps/runner/           just-standards-runner: connects your machine to the hosted app and runs its fixes and check runs with your Claude Code
packs/README.md        how to write a pack or a pack source, and the SDK
packs/RECIPE.md        the recipe template every item follows
packs/<pack>/notes.md  what fix runs learned about the code a pack applies to, added to fix prompts
packs/website/         og tags, icons, robots + sitemap, sitemap health, JSON-LD, llms.txt, security headers, hero, canonical host, 404, TLS, lang, viewport, charset, manifest, domain expiry, theme-color
packs/sharing/         the full Open Graph set, a 1200×630 share image, the X large-image card
packs/seo/             titles, descriptions, self canonicals, one h1, hreflang, internal links, alt text, indexable, breadcrumbs, URL hygiene
packs/ai-visibility/   AI crawlers let through, server-rendered content, entity facts, customer answers
packs/eu-consumer/     privacy policy, terms, company identity, ADR, security.txt, SPF and DMARC, cookie consent, Consent Mode v2
packs/security/        no exposed .git/.env files, CSP, framing, Referrer-Policy, cookie flags, Permissions-Policy, no version banners
packs/content/         no expired offers, broken images or placeholders, a contact in every footer, this year in the footer
packs/i18n/            every language reachable, unknown locales 404, copy in the page's language, a switcher that keeps the page
packs/analytics/       an analytics tool on the page
packs/performance/     Core Web Vitals (CrUX), Lighthouse, TTFB, static caching, page weight, console errors, render-blocking third parties, image formats
packs/accessibility/   axe-core, keyboard reach and visible focus, skip link, reduced motion, accessibility statement
packs/local-business/  LocalBusiness JSON-LD per location, location pages, NAP, map link, current hours
packs/scanners/        Mozilla Observatory, W3C Nu checker, OSV for dependencies, gitleaks, the repo's lint and typecheck
packs/nextjs/          no segment config under cacheComponents, next/image, next/font, the Metadata API, a current Next
packs/payload/         Payload CMS sites: uploads in object storage, committed migrations, CMS redirects, live preview
packs/repo/            README from the code, description, homepage, license, .gitignore, no .env, AGENTS.md, .env.example
packs/architecture/    code grouped into modules, imports through module interfaces with no cycles, a domain glossary (from mattpocock/skills)
```

## CLI

Needs [Bun](https://bun.sh) (tested with 1.4.5, the version CI runs), git 2.31 or newer, for the repo pack `gh`, and for browser items a Chromium that playwright-core can start (`bunx playwright-core install chromium-headless-shell`; an older Playwright's build, Google Chrome or `STANDARDS_CHROMIUM` also do). Chromium starts with its own sandbox, which on Linux needs user namespaces (or `CHROME_DEVEL_SANDBOX` naming a root-owned setuid `chrome_sandbox`, mode 4755); in a container that is itself the boundary and has none, `STANDARDS_CHROMIUM_NO_SANDBOX=1` starts it without. A workspace is a folder with `businesses/<id>.yml` (assets, adopted packs, waivers), `businesses/<id>.context.md` (what a worker should know about the business), `workers.yml` (Claude Code presets) and optionally `packs.yml` (pack sources); `standards workspace init` makes one, and `engine/core/workspace/schema.ts` is the format.

git runs only in checkouts whose own config (`.git/config`, a worktree's, and the files they include) holds plain settings, each judged by its name and value: remotes and branches, your name and signing key, sparse checkout, LFS's format version and sign-in, the token entries `actions/checkout` writes, and the like. A key that can name a program or an address, such as `core.sshCommand`, `core.pager`, an alias, a filter or diff driver, a credential helper or `url.*`, stops the command with an error that names it and the file it is in: remove it there, or move it to your own `~/.gitconfig` (in CI, check out with `persist-credentials: false` rather than leave a token in the checkout). `actions/checkout` with `lfs: true`, like `git lfs install --local`, sets LFS's filters in the checkout, which are refused too: run `git lfs uninstall --local`, then `git lfs install`, which sets them in your own config. The GitHub token goes only to remotes on github.com, and LFS files are checked out only from the origin's GitHub LFS address, over https. Before each new worktree, a pack source and `standards clone`, private LFS files are fetched with `GH_TOKEN`, or with the sign-in the command was given, for that address alone. A repo with its own LFS server isn't supported for fix runs. A repo whose origin isn't on GitHub is checked out only when its tree has no LFS files, even if only images are in LFS, so its lint and type checks are errors too; the error names the files. Installs with install scripts off need Yarn 3 or newer for a Yarn 2+ lockfile (`--mode=skip-build`); Yarn 2 is refused, in checks and in a fix's install. This rule reduces what a checkout's own git settings can do; it doesn't make such a checkout safe. Don't run checks or fixes in a folder that came with its `.git` from someone you don't trust: clone the repo yourself.

The CLI is on npm as [`just-standards`](https://www.npmjs.com/package/just-standards), with the built-in packs; it runs on Bun, and the package also exports the SDK packs import (`just-standards/sdk`):

```bash
bun add -g just-standards     # then: standards <command>
```

Install it, rather than run it with `bunx` inside a repo: there, `bunx` starts whatever program of that name the repo has in its `node_modules`. The installed `standards` starts outside the folder you are in, so nothing there changes what it runs; set its variables in your shell. Relative and empty entries of your `PATH`, such as `node_modules/.bin`, are not searched for `git`, `gh` or a checked repo's tools. It needs `sh`; on Windows, Git for Windows has one (not tested).

A host that runs the engine (a web app, a runner) can also import `just-standards/schema` (the model's zod schema: `Pack`, `Item`, `Area`, `Basis`, `Severity`…, without the loader), `just-standards/guard` (which URLs a check may reach: `scannable`, `PrivateAddressError`; `excludeHosts`, for domains to leave alone), `just-standards/env` (the environment schema, `secretVar`), `just-standards/report` (the v1 result's types and `joinResults`: the results of several scans as one, without Bun), `just-standards/install` (`installLocked`: a checked repo's locked install, its download apart from its scripts and no token given to either), `just-standards/started-in` (imported first by a command started through its `.sh`: moves it back into the folder it was given) and `just-standards/contract/sample-result.json` (the frozen v1 result of `standards scan --json`, its rules in `sample-result.md`). Packs import only `just-standards/sdk`.

`standards scan` and `standards check` take `--excluded-hosts <file>`, domains that are asked nothing, one a line, each with all under it. A check that would have had to couldn't be measured (`excluded`), and nothing says which domain it was. A page that moves to one by a script or a meta refresh answers for itself first: the checks that read only its HTML still judge it, and only those that open it in a browser are `excluded`. A page that loads a file from one gets no browser check either, and never fails for it. With any list, PageSpeed Insights is asked only for a page the checker's own browser could load to its end, and Observatory only for a site whose root gave the checker a page over http and https, or where nothing listens.

From a checkout of this repo, the commands below run it from source:

```bash
bun install
```

```bash
export STANDARDS_WORKSPACE=~/Projects/standards-workspace
```

```text
bun engine/cli/standards.ts check [business…]                 run the checks and save the results
bun engine/cli/standards.ts status [business…]                the saved state of every cell
bun engine/cli/standards.ts prompt <business> <asset> <item>  the fix instructions for a worker
bun engine/cli/standards.ts spec <business> <asset>           every adopted standard by category, with recipes: a definition of done
bun engine/cli/standards.ts validate                          load the workspace and every pack
bun engine/cli/standards.ts packs                             every loaded pack and its source (built-in, a pack source, the workspace)
bun engine/cli/standards.ts packs sync                        clone or update the git pack sources in the workspace's packs.yml
bun engine/cli/standards.ts fix <business> <asset> <item…> --worker <id> [--interactive]
                                                       a worker fixes the items in a new worktree and opens a PR
bun engine/cli/standards.ts runs [business…]                  the fix runs, newest first
bun engine/cli/standards.ts runs transcript <id>              everything Claude Code printed in a run
bun engine/cli/standards.ts runs sync [run…]                  read open PRs and check their previews; clean up after merged and closed ones
bun engine/cli/standards.ts pr view <run>                     the run's pull request: state, checks, files, body
bun engine/cli/standards.ts pr merge <run> [--method merge|squash|rebase]
                                                       merge it, then clean up like runs sync
bun engine/cli/standards.ts workspace init <dir>              businesses/, workers.yml with the presets, .gitignore
bun engine/cli/standards.ts worker set --json '<Worker>'      add or replace a worker in workers.yml
bun engine/cli/standards.ts worker remove <id>
bun engine/cli/standards.ts worker allow <id> <rule>          add a rule such as 'Bash(python3 -)' to its allow list
bun engine/cli/standards.ts business set --json '<Business>'  write businesses/<id>.yml
bun engine/cli/standards.ts business remove <id>
bun engine/cli/standards.ts clone <business> <asset> [--into <dir>]
                                                       clone the asset's repo into ~/Projects/<owner>/<name> and set its path
bun engine/cli/standards.ts github status                     who gh is signed in as
bun engine/cli/standards.ts github login                      sign gh in through the browser
```

Output is a table in a terminal and one JSON object per line when piped (or with `--json`). `fix` and `runs` always print NDJSON. A fix run works in `<path>/.worktrees/std-<item>`, records itself in `<workspace>/.state/runs/<id>/`, and exits 0 only when it ends with a PR; the worker reports the PR, a summary and what is still missing through the `finish` tool of `standards mcp`. Before the worker starts, the run installs dependencies from the lockfile. The worker waits for the PR's CI and fixes what fails, and a run that needs something from a person leaves a draft. The run's items are then checked on the PR's preview deployment; a protected Vercel preview needs `vercel_bypass` on the asset and the secret in the workspace's git-ignored `secrets.yml`. Each item has a category and a severity, may require other items (a cell waits, blocked, until they pass), and may name the tools its fix needs. A run labels its PR `std:<item>`; once a labeled PR is merged and deployed, `runs sync` checks those items again on every site of that repo. `businesses/<id>.context.md` and the `notes.md` of each pack with an item on the asset go into the worker's prompt, and `spec` prints every standard of an asset as one brief. A run ends only when its items pass on the PR (the preview standing in for production, a repo checked on its worktree); while one fails, the worker is sent back, twice at most.

Writes (`worker`, `business`, `clone`) are validated first and rewrite the YAML file whole, so comments in it are lost.

A business, for example:

```yaml
id: acme
name: Acme
assets:
  - { id: site, kind: website, url: https://acme.example, repo: acme/site, path: ~/Projects/acme/site, stack: next }
  - { id: repo, kind: repo, repo: acme/site, path: ~/Projects/acme/site }
packs: [website@1, repo@1]
worker: sonnet-fixer
waivers:
  - { item: website/og-video, asset: site, reason: no brand video yet, until: 2027-01-31 }
```

## Packs from other repos

The packs here are generic: what any site or repo should meet. Anyone can keep their own standards in their own repo and load them next to these, as a **pack source**:

```text
my-standards/
  standards.yml                 sdk: 1      the SDK major its checks are written for
  packs/<pack>/pack.yml         the same format as packs/ here
  packs/<pack>/items/<item>/    item.yml, recipe.md, check.ts, check.test.ts
```

A check imports only the SDK, never a path into this repo or into another pack:

```ts
import { type Context, crawl, type Outcome } from 'just-standards/sdk'
import { perApp } from 'just-standards/sdk/next'
```

A workspace lists its sources in `packs.yml`:

```yaml
- id: justanarthur
  path: ~/Projects/justanarthur/standards-justanarthur   # a local checkout, used as it is
- id: acme
  git: https://github.com/acme/standards.git              # cloned by `standards packs sync`
  ref: v1.2.0
```

When a source loads, the engine links `just-standards` inside it to itself, so a source's checks always run against the SDK of the engine running them. A source can't reuse the id of a built-in pack or of another source. `standards packs` lists every loaded pack and where it came from. The SDK and the rules for pack authors are in [packs/README.md](packs/README.md).

justAnArthur's own standards (the payload-www toolkit, the repo house style and its `repo-standard` skill, the agent conventions, og:video) are such a source: [standards-justanarthur](https://github.com/justAnArthur/standards-justanarthur).

## License

[MIT](LICENSE).
