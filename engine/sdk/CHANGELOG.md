# just-standards/sdk changelog

What changed for pack authors, newest first. The SDK ships in the `just-standards` package; its version is the package's.

## Unreleased

- **`AMOUNT` from `just-standards/sdk/money`** (additive): the pattern of an amount with its currency, either side, that `lawful-eu` used alone.
- **`hidesByStyle(style)` from `just-standards/sdk/text`** (additive): whether an inline `style` hides its element, as `visibleText` reads it.

## 0.20.0

### For hosts

- **`--excluded-hosts <file>`** of `standards scan` and `standards check` (`excludeHosts(domains)` of `just-standards/guard`, for the whole process) names domains the
  checker leaves alone, one a line, each with everything under it. A line that is no domain, an address included, stops the run and is named by its number. Without a list
  nothing is different.
  - The checker asks nothing of them: not where a page redirects, not for a file of a page in the browser. A check that would have had to, a browser's of a page that asks
    them for anything, couldn't be measured, with the new reason `excluded` and one fixed sentence, which names no host.
  - Where the asset's own page leads there, every check that reads the site is `excluded`: with a list, that page is asked first, one more request a site in
    `standards check`. A crawled page that leads there is left out of the sample, and the evidence says how many were.
  - A site's own link to such a host is asked by no check and changes no verdict. It stands in evidence as it does without a list, but for a chain of redirects, which is
    left out. A walk (`--journey`) refuses such a link as it does any to another host.
  - A page that moves on by a script or a meta refresh is stopped in the browser, so the browser's checks are `excluded`; the checks that read only its HTML judge the
    page as served, so such a result still has findings.
  - Upgrade step, before you give a list: a strict reader of `reason` adds `excluded` (`CouldntMeasureReason` in `just-standards/schema`).
  - **With any list, a service that visits pages itself is asked for fewer of them**, whatever the site has to do with the list. PageSpeed Insights gets a page only after our
    own browser loaded all its height, until nothing was asked for in 5 s, and met no such host. Observatory gets a host only after its root answered a plain request of ours
    over http and https with a page (one that says it isn't there included), or nothing listens there. Else the check couldn't be measured: `refused` or `unavailable` as our
    request ended, `error` for a page our browser couldn't see to its end or that still asked for more after 15 s, no reason where the cause isn't known.
  - It costs one more load of the page in our browser for each page and strategy of PageSpeed Insights, with 5 to 15 s more at its end.
  - Limits. What a page asks for later than that, or serves to such a service and not to us, isn't known to us: the service may then meet such a host. A firewall that
    resets our connections alone looks as if nothing listened.
  - A walk that misses a script, a frame or data from such a host says nothing of the site's want of a page (`request_refused`), also where only a picture or a tracker
    was led there by a redirect, and its pictures lack what the host would have shown. A link to such a host that is also dead or private is refused as one to another host; without a list, as one that can't be reached.
  - For packs: `clearToVisit(url)` (`{ clear, reason }`) is asked before an address is handed to such a service; `leftAlone(url)` is for a check whose evidence would say
    which host was left out.

## 0.19.0

### For hosts

- **`standards scan --journey <dir>`** (`journey: { dir }` of `scan`) has a model walk the site toward one task after the checks, and only read it. The v1
  result gets the optional key `journey`; no count, result or exit code changes, and a joined result has none. Its rules are in
  `just-standards/contract/sample-result.md`.
  - Upgrade step for a strict reader: add `journey: Journey.optional()` (from `just-standards/schema`) before you ask for a journey.
  - It holds $0.40 of the AI budget for both runs before the first: `STANDARDS_AI_RUN_USD` needs room for that beside the checks, and a host's own `AiBudget`
    must give the whole amount that `reserve(model, whole)` asks for, else the walk isn't made (`budget`). It takes up to four minutes.

- **`standards scan --without <pack/item>`** (repeatable; `without` of `scan`) leaves checks out of a scan, full or partial: they aren't run and nothing is asked for them,
  of the site or of a model. Each is in the result as couldn't measure with the reason `budget` and evidence that says it was left out on purpose. A key that
  isn't in the scan is refused by name. Joined with an earlier result (`joinResults`), a check left out takes the place of its earlier verdict, as a paused one
  does. The v1 result's shape is the same, so a strict reader needs nothing.

## 0.18.0

### Breaking for hosts that read the v1 result strictly

- **The v1 result says which pages the scan read, and where a finding is** (engine/contract/sample-result.md), all optional and additive:
  `crawl` on the result; `pages` and `pages_total` on a not met finding of `accessibility/viewport`, `seo/indexable`, `content/broken-images`,
  `content/no-placeholder` and `content/contact-reachable`; `links` and `links_total` on one of `seo/internal-links`. Upgrade step, before
  the engine: add to the result `crawl: Crawl.optional()`, and to a finding `pages: z.array(z.string()).optional()`,
  `pages_total: z.number().optional()`, `links: z.array(LinkProblem).optional()` and `links_total: z.number().optional()`, with `Crawl` and
  `LinkProblem` from `just-standards/schema`. A reader that ignores unknown keys needs nothing.
- `standards check --json` gives the same four keys on a result's line. No check changed its verdict or its version, and the map costs no request.

### Fixed

- `seo/indexable` asks for a clean page as Googlebot also when another page with its path on the other host (`www`), or whose path begins with its own and
  a colon (`/a` and `/a:b`), carries a noindex: one more page in that sample, and in its count.
- A character reference to half a character (`&#xD83D;`) is read as U+FFFD, as browsers do, in every text a check quotes. Before, it came through as it
  was, and a database that takes only valid text (Postgres `jsonb`) refused the whole result.

### For pack authors

- `just-standards/sdk/links`: `pagesFound(problems)` gives a failing outcome its `pages`, and `linksFound(links)` its `links`, within their limits.
  Keep each problem as `{ page, said }` (`PageProblem`) and make the evidence of the same list, so that the two can't disagree. Give none where the
  finding is about the whole site.

## 0.17.0

### For hosts

- **A worker's `max_cost_usd` is the most a whole fix run may cost**: worker, reviews, AI-judged checks and every round together. Before,
  each review could take half of it on top, so a run could cost up to twice as much. 60% is the worker's own limit now (`review.share` of a worker says how much is
  kept for the reviews, 0.4 unless set), and no further round starts unless half of the first and a review like the last still fit. An item judged by AI needs a cap of $0.20 (Haiku), $1 (Sonnet) or $2 (Opus) at least, or the run is refused. Upgrade step: raise
  `max_cost_usd` where runs now end at their maximum.
- **A look before a fix is part of its cap**: `standards fix --spent <usd>` takes what a check right before it cost. The runner says it, and refuses a
  fix without a `max_cost_usd`. `standards fix --dry-run` says whether a fix could start, before that check is paid for. `just-standards/budget` has the budgets of the AI judge for a host that starts checks itself.
- **A command's AI budget lets a call wait for those under way** instead of refusing it: a check that asks a judge for each language gets all its answers.
- **What a run may still spend is in `run.json` before it is spent** (`uncounted_usd`), so one that is killed has told of it. It is the most, not what was spent. A fix whose `max_cost_usd` can't pay for its review, or of which the
  check before it left too little (`--spent`), is refused: $0.25 for a `must` item with the default reviewer.
- **A fix can hand its change over instead of opening a pull request**: `standards fix --hand-over <folder> --base <commit>` writes each round's commits as a git bundle, says so with a `change` line, and waits on
  its input for a `checked` and, after `review_wanted`, a `reviewed` line, at most `STANDARDS_ANSWER_MS` (30 minutes) each. It starts no `gh` and pushes nothing. The `change` line names the most its checks may cost (`max_usd`). New lines only with that option; `run.json` and the other lines are as before.
- **`standards review <business> <asset> <item…> --base <commit> --head <commit> --worker <id> --max-usd <usd>`** reviews any commits of a checkout, without a run.
- **A change can't hide from its reviewer any more**: files that a `.gitattributes` calls binary are shown in the diff like any other. Only pictures, fonts and the like are named instead, and the reviewer is told which. That holds for the reviews of runs and of commits; `review-pr` blocks on such a file, as before.
- **A worker can sign in with an API key**: `auth: api_key` in `workers.yml` gives it and its reviewer `ANTHROPIC_API_KEY`, whose account pays. Without the key the run is refused, never started on the profile's login. Whatever the worker runs can read that key: only for a machine made for one run.
- **`run.json` says what a run cost and where it is** (additive): `spent` per round, `check_cost_usd`, `uncounted_usd`, `max_cost_reached`,
  `stage`, `app_dir`. `standards fix --json` tells each change with a `run` line whose `event` is `changed`, between `started` and
  `finished`. Upgrade step: a reader that takes any `run` line for the end looks at `event`.
- **A fix works in an app's folder of a monorepo**: an asset whose `path` is a folder of a repo gets a worktree of the whole repo, with
  its dependencies installed at the nearest lockfile and its checks read in that folder.
- **A fix of a framework's check works through the runner**: whether the asset has the framework is read from the files the run works in, no
  longer from the person's own checkout, which may not be there. Where it doesn't apply, the run is refused and its files go again.
- **`just-standards/sites`: what may be written on a customer's site.** `refusedText(path, text)` says why a text can't be changed at
  all, `refusedChange(path, before, after)` why a change isn't one of plain words on one line: as data, for a host's own sentences. The
  Norma plugin asks the same on the site. A path the plugin has none of is refused as that (`why: 'path'`). No Bun, no files.
- **A fix run that breaks off ends.** When `fix` throws (a host's listener that fails, a full disk), its Claude Code is killed and the
  record ends as `failed`, with the error's message (cut to 300 characters), or as `stopped` when a person had stopped it. Before, the record said `running` for good
  and the worker went on.
- **A run's `run.json` is written whole.** It goes to a file beside it (`run.json.<random>.tmp`) that then takes its place, so a crash
  leaves the old record or the new one, never half of one.
- **A run's files are for their user alone:** `run.json` and `events.ndjson` have mode 600, their folder 700. Before, everyone on the machine
  could read them.
- **What a run's record quotes shows no secret the engine knows of:** its `error`, `setup.error`, a review's `error` and a preview's `note`.
  Left out, before a long text is cut: the values it holds (its own tokens and keys, `STANDARDS_SECRET_*`,
  GitHub and packages tokens, the workspace's `secrets.yml`; as they are, in an address, or each alone in base64, and split by a line break), private
  keys, passwords in addresses, and lines with a credential in its issuer's format. Values under 8 characters are not looked for.

## 0.16.1

A host that refuses the checker is not measured, and every request names the checker.

### For people who run it themselves

The checker now sends the name `just-standards (+https://github.com/justAnArthur/just-standards/blob/main/CHECKER.md)`: a plain
request sends it alone, a browser's, a crawler's or a phone's user agent carries it after its own. Set your own with
`STANDARDS_CHECKER`. A site whose home page refuses the checker (401, 403, 405, 406, 429, 454, 455, 466, or a firewall's
challenge) now gets "couldn't measure" instead of "not met", and the checks that need a page never pass on zero pages read.

### For hosts

- **A finding in the v1 scan result gains an optional `answer` key**, `{ status, refusal }`, on `ai-visibility/reachable` only
  (engine/contract/sample-result.md). Upgrade step: a strict reader adds `answer: HomeAnswer.optional()` (from
  `just-standards/schema`) to a finding before it takes this version. `Outcome.answer` and `Result.answer` are new too.
- **`reachable` is not met for a home page that answers an error no host is known to refuse with** (400, 402, 404, 410,
  451, any other 4xx, a status over 599), where it was couldn't measure before. A server error, no answer or a timeout stays couldn't measure.
- **A check that needs the home page is couldn't measure, `unavailable`, when it answers an error that is no refusal** (400,
  402, 404, 410, 451, a server error), where some were not met before. Checks that read the crawl still read the other pages
  when the home page is only missing (404, 410).
- **No HTML page read is `refused` or `unavailable`**, no longer `prerequisite`.

### For pack authors

- `just-standards/sdk/links`: `readPage(url)` and `readPages(urls)` read pages as `htmlOf` does and say which the host refused
  the checker. `unlessUnread(outcome, refused, kind)` turns an outcome that could depend on one into couldn't measure,
  `refused`; `kind` is `'missing'` (not found, or met) or `'wrong'` (wrong on a page read: a fail stands). `standing(findings,
  refused)` picks the findings a fail may name. `htmlOf`, `reachable` and `answering` leave a refused page out silently, a
  challenge answered with 200 too.
- `just-standards/sdk/places`: a refused page carries `refused: true` and no HTML. `Survey.unread` lists the ones refused
  while the survey was built, `Survey.unreadContact` the contact page's, and `locationPage` returns its own `refused`. The
  survey is shared by a run's checks and is read-only: each check collects what it was refused. A location with anything in
  `refused` is unknown: it is neither at fault nor fine, another page found or not. `locationVerdict(found, faults, unknown,
  fail, met)` is the outcome for a check on locations, met only
  when the survey was refused no page (a refused sitemap isn't counted yet), and `refusedLine(page)` names a refused page.
- `just-standards/sdk/dom`: `DomFetch`'s response has `headers`.
- `just-standards/sdk`: `checker()`, the name the checker sends, and `withChecker(userAgent)`. Send a user agent of your own
  through `withChecker`. `sameForUa` takes the site's home page as a third argument, for a page of the site that isn't it.
- `just-standards/sdk/firewall`: `answerOf` (what a status and headers come to), `knownRefusal`, `refusalAt` (an answer for a
  file of a site, read more widely once its home page was refused) and `unreadReason`. `refused` and `refusal` take `wide`,
  for the home page. A refusal now includes 454, 455, 466, AWS WAF's challenge and a firewall's marked challenge at any
  status; a 466 is never asked again.
- `just-standards/sdk/site`: `unreadHome(ctx)`, the error of a check that found no home page to read, and `crawledSite(ctx)`,
  the home page and the pages read of a crawl for a check of both, or the error to return.
- **A challenge answered with 200 or 202 is no page of the site.** `sampled` leaves such a page out, and `htmlOf`, `legalPages`
  and `findPages` give nothing for it. A feature (`applies_when.feature`) or a jurisdiction is no longer read from one.
- `just-standards/sdk/legal`: `readLegalPage` gives a page the host refused the checker (`answerOf`) a `problem` and
  `refused: true`. A check says it couldn't measure it, never that the page falls short.
- `htmlPages` is an error when no page was read, never an empty list.

## 0.16.0

### For hosts

- **Chromium starts with its own sandbox.** On Linux that needs unprivileged user namespaces; where it
  can't start (Docker's default seccomp profile, Ubuntu 23.10+ with AppArmor's restriction, some CI), browser items are `error` with a
  message that says so, and no Chromium is started without the sandbox. Upgrade step: allow user namespaces, or set
  `CHROME_DEVEL_SANDBOX` to a root-owned setuid `chrome_sandbox` (mode 4755), or, only in a container
  that is itself the boundary, set `STANDARDS_CHROMIUM_NO_SANDBOX=1` (`0` by default; any other value is refused). For a runner's
  service, set it in the shell before `service install`. Chromium's environment is now an allowlist: PATH, home, user, temp, locale,
  `TZ`, Fontconfig's and the library path, `CHROME_DEVEL_SANDBOX`, and proxy variables without an `@` in their value. A proxy that needs a sign-in isn't passed.
- **A pack's folder is named by its id.** A `pack.yml` whose `id` isn't its folder's name is refused when the workspace loads, in the
  engine, a pack source and a workspace's own `packs/` alike. Upgrade step: rename such a folder to the pack's id. A pack source may not be
  called `built-in` or `workspace`, and a pack source's item may not alias a key of another origin: one in a pack the built-in packs or
  another source supply, a key an item of theirs has, or an old key one of their items already lists. An alias into a pack nobody else
  supplies is fine, so a source can rename or retire its own packs, but a source's item may not have a key that another origin's item
  lists as an old key. The aliases of built-in and workspace items are as they were.
- **A partial scan: `standards scan <url> --item <pack/item>…` and `--interval daily|weekly|monthly…`**, and `items` and `intervals` in
  `scan()`. Only those items run, with what decides their results: the items an `implies` ties to them, and `ai-visibility/reachable`
  when the site refused any. Each result is the one a full scan gives. A name a scan can't run is refused before anything is asked.
  Without either, a scan is what it was. Before, `scan` took `--item` and ignored it.
- **`coverage` on the v1 result of a partial scan and of joined results** (additive, on a full scan's only with `--coverage`): when each item was checked
  and at which version, and the items of the standard that weren't. Upgrade step: a strict reader adds `coverage: Coverage.optional()`
  (from `just-standards/report`) before it asks for a partial scan (engine/contract/sample-result.md).
- **`just-standards/report`**: the v1 result's types, `Coverage`, and `joinResults(results)`, one valid result of several scans of a site.
  It needs no Bun.
- **`--owner-agreed`** (`ownerAgreed`): the named items that need the site owner's agreement run, after everything else. Never without it,
  and never by an interval.
- **`--check-bypass`** (`bypass` in `scan()`): the site's firewall secret, from `STANDARDS_SECRET_CHECK_BYPASS` (packs/README.md).
- **`which(program, cwd?)`** (`just-standards/sdk`): where a program is on the engine's PATH, without its relative and empty entries,
  which name folders of whatever a program is started in. Upgrade step: use it in a check instead of `Bun.which`.
- Stopping `standards scan` (TERM, HUP) without `--max-seconds` stops its AI judges too.
- **`standards check` keeps to `STANDARDS_AI_RUN_USD`**: one budget for the whole command, whatever businesses and items it checks. An
  item it has no money for is `error` with the reason `budget`; `0` asks no judge. Each item keeps its own model, and a call starts only
  when all it may need is free: `STANDARDS_AI_CALL_USD` ($0.02) on Haiku, 5 times that on Sonnet, 10 on Opus, 20 on any other. So a budget
  under $0.02 judges nothing. With it set, results also carry `uncounted_usd`, as a scan's do. Claude Code checks its limit after each
  response, so every judge running at that moment can still end over its own share by one. Unset, nothing changes. From code: `commandBudget` and the last argument of
  `checkBusiness`.
- **When looking up a package's latest version, the engine sends the GitHub token to `https://npm.pkg.github.com` alone.** Upgrade step: none for GitHub Packages. A scope an `.npmrc` maps to any other
  registry is asked there without a token, and `npm-latest.ts` no longer reads it ahead.
- **jscpd 5.4.3 is a dependency of the package**, for `code-quality/duplication`. Upgrade step: install the optional dependencies (its binary is
  one per platform); a jscpd of your own on PATH is no longer used, and can go.

### Changed

- **What a check reads is remembered for its check run only** (`runMemory`: crawls, pages, sitemaps, visits, PageSpeed
  answers, GitHub metadata). Before, a process kept them by address until it exited, outside a scan. In 0.15.0, `standards fix`
  could judge its re-check of a preview that kept its address by pages read before the fix, `runs sync` could do the same for
  two runs on one address, and a library caller of `crawl`, `page`, `survey`, `sitemapUrls` or `runCheck` got the first read
  back on every later call. Now a command, a check and a preview look share their reads in their run and forget them after;
  a call outside a run reads the site each time. Upgrade step: a check that reads the crawl twice compares pages by URL, not
  by object.
- **A dependency's version is read anew by each look** (`stacks`, `applies_when.dependency`). Before, a process kept it by
  folder, so a library caller that looked again after an upgrade in that folder got the old version.
- **An install with scripts off runs none with Yarn 3 and newer** (`installDeps`, the runner's check runs): `--mode=skip-build`.
  Before, the repo's own `postinstall` still ran, and in a fix run ran twice. A repo that pins another pnpm version in
  `packageManager`, or has pnpm `configDependencies`, installs when the user's `.npmrc` holds a token for that registry. Yarn 2, not
  known here to keep them off (`--mode=skip-build` is tested from Yarn 3), installs nothing and says so. A repo's programs get the proxy variables (one with a sign-in in
  it is left out, and the install's note names the variable) and `COREPACK_ENABLE_NETWORK`, and an isolated install keeps the user's
  `no_proxy`. A `yarn --version` that fails is an error: nothing is installed.
- In a scan of a site that limits its visitors: a check's own `reason` is kept when it was also kept from asking; a `Retry-After` that
  proved too short is doubled; a file is given up after two waits in vain, not after two requests that waited for the same one; and a
  crawl's evidence says how many pages weren't asked for.
- **A check that read a crawl neither passes nor is `na` when not every page could be read**: the site turned the checker away from some (a
  429 or a firewall's challenge, or pages not asked for after one), a page its sitemap lists answered 401, 403, a server error or nothing, or most
  pages found by links did. It is `error` (`refused`, or `unavailable` when nothing refused the checker) and names them, in `standards check` too.
  A page that answers 403, a server error or nothing is asked for once more first, after its `Retry-After`, as long as that gets somewhere. All second
  asks of a crawl together, with their waits, get a sixth of the time the scan has left, or 45 s without a limit: a page whose first answer took longer
  than what is left isn't asked for again, and a second answer that comes too late is dropped: the first one counts. None is after three that got no page, or after a 429, a challenge or a page that hung. A login or a broken page found by a link alone is named and costs nothing. What fails without them still fails.
- **`bypassed(url)`** (`just-standards/sdk/firewall`) also says yes once a request for `url` carried a site's secret on a hop it was redirected
  to. Ask it after the check's requests.
- **A script check that runs the checked repo's own programs says so**: `check: { kind: script, runs_repo_code: true }`. `standards check
  --repo-code skip|only` keeps those items apart from the rest, so that no process beside them holds a token; `only` refuses to start with one.
  Upgrade step for packs: say it on each such item. In `skip`, `exec`, `run` and `installDeps` throw when they would start a program of the checked repo,
  or any but git and gh in its folder, so an item that doesn't say it is `error` there.
- **`standards` starts outside the folder it is given in** (its command is now `engine/cli/standards.sh`): in a checked repo, `bunfig.toml`,
  `tsconfig.json` and `.env` chose code to run and variables. Upgrade step: set variables such as `PSI_KEY` in the shell. `bun engine/cli/standards.ts` from a checkout of this repo still reads them.
- **`standards check`** without `--repo-code` says on stderr, once, when the repo's own linter or tsc runs beside a token. Nothing else changes.
- A worker's `allow` rule can't start with `-`.
- **`installDeps`** gives a repo's settings no token: private packages of the registries the user's `.npmrc` signs in to come through a registry
  on this machine, for the install alone. A package that can't be read is named in the error.
- **`engine/cli/install.ts <checkout> [<app folder>] --token-file <file>`** does that install for a sandbox run: the file is deleted before
  anything of the repo runs, and the token is in no environment. Upgrade step for hosts: run `standards check --repo-code skip` with the tokens,
  then this, then `--repo-code only` without any. `installLocked` (`just-standards/install`) is the same from code.
- **`standards fix --base <commit>`** starts the fix from that commit rather than origin's default branch as it is fetched.
- **The Claude Code of a fix or an `ai` check no longer gets the engine's registry tokens and keys**: `NODE_AUTH_TOKEN`, `NPM_TOKEN`,
  `YARN_NPM_AUTH_TOKEN`, `BUN_AUTH_TOKEN`, `PSI_KEY` and every `STANDARDS_SECRET_*` stay with the engine; `GH_TOKEN` still reaches a fix,
  which pushes and opens its pull request. Upgrade step: a recipe whose fix ran a command that needed one of them (an install of private
  packages, a call with the key) leaves the install to the engine, which installs a fix's checkout itself, or drops that step.
- **No git runs in a checkout whose own config has a setting outside a short list of plain ones** (`run`, `exec`, `untrustedGit`, and gh
  started in a checkout): a remote's address, a branch's upstream, the user's name and signing key, sparse checkout, LFS's format version
  and GitHub sign-in, the token header and `includeIf "gitdir:…"` files `actions/checkout` writes, and the like. Its `lfs: true`
  sets LFS's filters in the checkout (as `git lfs install --local` does), which are refused: `git lfs uninstall --local`, then
  `git lfs install`. Each is judged by its key, its
  remote's or branch's name and its value; an included file's settings by the same rule, whether its condition holds now or not. The rest, such as `core.sshCommand`, `core.pager`, an alias, a filter or diff driver, a credential helper, `url.*`, hooks in
  config or a remote address of the form `<helper>::<address>`, can name a program or an address of the repo's choosing, so the command
  ends with an error that names the key and its file, and a check is `error`. Names and refs from a repo or GitHub reach git after
  `--end-of-options`. The config is read again before each call, its included files too, and
  one git can't read (another owner's folder) is refused the same way. A partial clone is fine when its promisor remote is on github.com,
  and a submodule's `core.worktree` where git wrote it. Upgrade step: remove such a key from the checkout's config, or move it to your own
  `~/.gitconfig`, which this never reads; git 2.31 or newer, an older one is refused with a message that says so. The rule reduces
  what a checkout's own settings can make git do; it doesn't make a checkout from someone you don't trust safe to run in: clone such a
  repo yourself rather than run checks or fixes in a folder that came with its `.git`.
- **git gets the GitHub token only to reach a remote on github.com**, over https or ssh, and gh gets it; no other program, folder or host
  does, whoever started it. git runs none of the checkout's hooks or its file-system monitor, never recurses into submodules, and checks
  out LFS files from the origin's GitHub LFS address: a commit whose `.lfsconfig` names another address is refused before it is checked out,
  and so is a tree with files that git's attributes hand to git-lfs (the tree's `.gitattributes`, `info/attributes`,
  `core.attributesFile`) whose origin isn't on GitHub, even if only images are in LFS: lint and type checks included. A fix's
  worktree, a pack source and `standards clone` fetch private LFS files with the GitHub token for that address alone; the
  checkout and its filters get none. The download runs as the command it is for, with its sign-in and its stop, and shares its one
  deadline; `standards` ends a download on Ctrl-C or SIGTERM (`scan` and `review-pr` on SIGHUP too). Neither `GIT_LFS_SKIP_SMUDGE` nor `git lfs install --skip-smudge`
  leaves pointers in a checkout from a GitHub origin. The host's token is added only where that command has no sign-in of its own. In a partial clone, what this needs is fetched
  in batches, never file by file. Every `git worktree add` through `run` or
  `exec` fetches them first, so a fix's, a review's and a lint worktree get them alike; a tree git can't read is an error, not one
  without LFS files.
- **A baseline is "none yet" only when the file isn't in the commit**; a missing object is an error, so the ratchet doesn't loosen.
- **Programs are looked up on `PATH` without its relative and empty entries**, so a repo's own `node_modules/.bin` or current folder
  never stands in for a program the engine runs, such as git, gh or claude. `which(program)` from `just-standards/env` is that lookup.
- **An isolated install's local registry serves only the packages its lockfile names**, and pnpm itself where the repo pins a
  version; any other name gets a 404. That is no boundary: the repo writes its own lockfile, so it can name any private package the token
  reads. With `scripts`, a bun or yarn install downloads as before and then runs the scripts offline with the user's own `HOME`, so what a
  `postinstall` puts there (a browser, a binary) stays. No token is passed to the scripts, but they run as the user and can read the
  user's files, signed-in tools included.
- An item with `stacks` reads a dependency's version from the lockfile when it isn't installed, and applies to one declared without a version
  (`catalog:`), which used to leave it out until an install.
- **`scopedLatest(name, registry, token)`** sends `token` to GitHub Packages over HTTPS only, and asks any other registry without one.
- **`get(url, { signal })`** obeys the signal, which it ignored before: the request ends with it, in its wait for a turn at the site and in its
  body too, and `get` throws the signal's reason. That says nothing about the site: `whyUnanswered` is undefined, where a site that
  doesn't answer is `unavailable`. Such a request is its own, shared with no other check. The engine's own limit of 20 s stays.
- **`get`** drops a request's `authorization`, `cookie` and `proxy-authorization` at a redirect to another origin, as a browser's fetch does.
- `ctx.ai.model` is optional: without it, each check's own model judges.

### Added

- **`directVersions(file, text)`** and **`readDirect(co, file)`** from `just-standards/sdk/lockfiles`: which locked version a manifest itself gets, not a
  copy something else brought in; `LINKED` for a workspace of the repo.
- `npmLatest` rejects with `Unreadable` for a package npm's registry doesn't have (404).
- **`withSettings(env, settings)`** from `just-standards/sdk/exec`: git settings added on the command scope (`GIT_CONFIG_COUNT`), after
  the ones `env` already has, so a host's git signs in without writing into a checkout's config.
- **`ownTool('jscpd')`** from `just-standards/sdk/exec`: the command of a tool the engine brings, never the checked repo's.
- **`alias(from, to)`** from `just-standards/sdk/testing/repo`: serves one origin from a local server in a test.
- **`aside(fn)`** from `just-standards/sdk`: runs reads a check can do without, such as one link of many. In a scan, one the site had
  refused throws (`whyUnanswered` says `refused`) without making the whole check `refused`. `seo/internal-links` reads its links so.

## 0.15.0

### Added

- **What repo checks kept re-deriving** (additive). `inRepo(ctx, judge)` and its `Verdict` (`just-standards/sdk/checkout`)
  run a judge on the asset's checkout and turn `{ fail }`, `{ pass }`, `{ na }` or `{ error, reason? }` into the
  outcome; `sdk/next`'s `Finding` is now its fail-or-pass part (the same type). `isDeployed(path)`
  (`just-standards/sdk/modules`) is source outside test, fixture and mock folders, and outside tests, mocks, examples and
  scripts folders at a package's root (deeper they can be routes: `app/scripts/page.tsx`); `NOT_DEPLOYED` is those
  folders alone, for config files. `listed` and `plural` (`just-standards/sdk/evidence`) word evidence; `listed` from
  `just-standards/sdk/exec` is the same function, `sdk/next`'s `listed` a different one with a fixed `, ` format. Upgrade
  step: none; a pack source that copied them imports them instead.

## 0.9.0 to 0.14.0

### Breaking for hosts and code that reads results

- **The v1 scan result gains an optional top-level `site_timing` key**, and `scan()`'s summary a `site_timing`: how the
  site answered the scan (its requests' median time to the first headers, its page loads' median time to the load event,
  and how many of each the site didn't answer in time, or dropped the connection of). A host reads it to say a slow site
  was slow, or that a site stopped answering, when the scan's time ran out, instead of guessing. Additive to v1, but a strict reader (unknown keys refused) rejects every result until it
  knows the key. Upgrade step: before you upgrade, add `site_timing: SiteTiming.optional()` (from `just-standards/schema`)
  to the result schema of any strict reader of `standards scan --json`, and `site_timing` to any `ScanSummary` you build.

- **A couldn't-measure finding in the v1 scan result gains an optional `reason` key, and `Reason` widens.** The key is
  additive to v1 (no v2), but a host that validates the result strictly (unknown keys refused, a zod `strictObject`)
  rejects every scan that has a couldn't-measure finding, which is almost every real scan, until it knows the key.
  `Reason` (`Outcome.reason`, `Result.reason`) widens from `'budget' | 'jurisdiction'` to eight members, `time` (below) included, so an exhaustive
  `switch` over it stops type-checking.
  Upgrade step: before you upgrade, add `reason: CouldntMeasureReason.optional()` (from `just-standards/schema`) to the
  finding schema of any strict reader of `standards scan --json`, and handle `refused`, `unavailable`, `prerequisite` and
  `error` (beside `budget` and `jurisdiction`) in any exhaustive switch over `Reason`. Then read `reason === 'budget'`
  instead of matching the evidence's wording ("AI checks paused…").

- **`CouldntMeasureReason` gains `time`**: a scan given a time limit ran out of it before the check finished. It is the
  checker's limit: not the site refusing (`refused`, `unavailable`), and not a check that broke (`error`).
  Upgrade step: a reader whose schema lists the reasons itself rejects a limited scan's result until it knows `time`; add it
  before you pass `--max-seconds` or `maxSeconds`, and handle it in any exhaustive switch over `Reason`. One that uses the
  enum from `just-standards/schema` gets it with the upgrade. A scan without a limit never has it.
- **A result may carry `uncounted_usd`** beside `cost_usd` (in `scan()`'s results and the `--stream` lines, not in the v1
  result): the budget share of AI judges that never said what they cost, because the time limit stopped them or their
  answer couldn't be read. It isn't part of `cost_usd`, unlike `unreported_usd` in a shortcut review's result, and no
  strict ceiling: Claude Code can end over its limit by one response. Upgrade step: a host that sums what scans spent adds
  both, and a strict reader of results adds the optional key.

- **AI-judged items need Claude Code 2.1.299 or later, and read only the checked asset.** With an older one such an item
  is `error` with the reason `prerequisite`, says to update Claude Code, and costs nothing. The judge loads none of Claude
  Code's settings files, so a sign-in set only there (`apiKeyHelper`, `env`) isn't used: sign in with `claude`, or set
  `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`. `fakeJudge` works as it did. A `claude` that doesn't say its version
  as Claude Code does (`2.1.299 (Claude Code)`) is refused too: a stand-in of your own has to answer `--version`.
  The review of a fix run needs the same version: with an older one the run ends `unreviewed`.

### Changed

- **In an anonymous scan (`standards scan`), `get` shares identical reads.** The same GET (URL, every header and its
  value) is sent once, and each check gets the answer as a `Response` of its own; a refusal, a 5xx, an error or a body cut
  short is shared with nobody, nor is a text over 5 MB or another body over 1 MB or without a `content-length`. `timed` is
  always a request of its own. Where a check measures the answer itself (its cookies, its cache headers, two answers
  compared), pass `cache: 'no-store'`: `get(url, { cache: 'no-store' })`. `standards check`, a preview's re-checks and
  watches share nothing, as before.
- **A scan waits when the site answers 429.** Every new request and page load of both lanes holds for its `Retry-After`,
  then goes on, for a third of the scan's time limit in all (two minutes without one). A check gets the 429 when its URL is
  refused on after that, or asks for a longer wait than is left. That URL isn't asked for again in the scan: `get` throws,
  and any check that wanted it ends as `error` with the reason `refused`, whatever it makes of the throw. The same holds
  for the whole site only when its scanned page is refused, or several of its pages are, and the scanned page is refused
  once more when asked again; a limited image or script never does that.
- **`homePage(ctx, init?)`** passes `init` to `get`, for a check that compares the home page with another answer.

### Added

- **Settings: input an item's check can't read from the asset** (additive). An item declares them in `item.yml` as
  `settings:`, a JSON Schema of an object; an asset sets them under the item's key (`settings: { <pack/item>: {…} }`),
  held to the schema when the workspace loads and before the check runs; the check reads them as `ctx.settings`, typed
  by `Context<S>` (`Context` without a type argument is `Context<unknown>`, as before). See packs/README.md, "Settings".
  Upgrade step: a host that builds `Asset` objects itself may pass `settings`; one that stores assets strictly adds the
  optional key.
- **`toolOf(url)`, `TOOL_HOSTS` and `ToolKind` from `just-standards/sdk/tools`** (additive): the booking, checkout and
  form tools a call to action hands a visitor to, by host, for packs that judge calls to action and the links to them.

- **`standards scan --max-seconds <n>`** and `maxSeconds` in `scan()`: what hasn't finished by then is `error` with the reason
  `time` and says the scan's time ran out; the whole result still comes, with a hanging browser too. `ScanSummary` lists those items as `unfinished`.
- **`credentialsIn(line, config)`, `passwordUrls` and `entropy` from `just-standards/sdk/secrets`** (additive): what on a
  line looks like a secret, by rule id and never the value: a credential in its issuer's format, a database URL's password,
  and with `config` a high-entropy value under a credential's name. Moved from `security-source/tracked-secrets`, which
  now reads them there; what it finds is unchanged. The engine's shortcut review refuses to post what it finds.
- **`run(cmd, cwd, signal?)` takes an `AbortSignal`** (additive) that stops the program.
- **A couldn't-measure result says why.** `CouldntMeasureReason`, a zod enum in `just-standards/schema` (its type in
  `just-standards/sdk`): `budget` (AI checks paused), `refused` (the host turned the checker away), `unavailable` (the
  site didn't serve the page), `prerequisite` (something the check needs is missing on our side) and `error` (the check
  itself failed); `jurisdiction` stays the `na` reason. The engine's runners (http, crawl, browser, dns, psi, repo, github,
  ai, the ratchet), the SDK's `homePage`, `htmlPages`, `unreachable` (places), `checkout` and `needsLocal`, and
  `ai-visibility/reachable` set it where they know the cause; a check that throws gets `error`, `prerequisite` for an
  incomplete setup (`ConfigError`, `AiNotDeclared`), or `unavailable` / `refused` when it threw because the site didn't
  answer. The checker's own private-address guard and a temporary failure of our resolver give no reason, and neither
  does a cause the engine can't tell. `whyUnanswered(error)` (`just-standards/sdk`, following `cause`) says which for an
  error `get` or `timed` threw; a crawled `Page` carries it as `unanswered`, a browser `Visit` the guard refused is
  `guarded`, and `Unverifiable` takes an optional reason. The v1 scan result adds it as an optional `reason` on a
  `couldnt_measure` finding (engine/contract/sample-result.md); states and evidence are unchanged. A pack's own `error`
  outcomes may set `reason` too; one that doesn't leaves the key out rather than guessing.

## 0.8.0

### Breaking for pack authors

Each of these turns a pack that loaded and passed before into one that fails `standards validate`, errors at run time or
loses results. Do the migration step before you upgrade.

- **`standards validate` enforces the v1 model for every pack** (errors, not warnings, for the bundled packs and every
  pack source a workspace loads alike; packs/README.md, "The model"). Each pack needs an `area` in pack.yml (`lawful`,
  `found`, `fast`, `safe`, `usable`, `trustworthy`, `converts` or `built-well`); each item a `basis` (its `sources`,
  each with a `type`, or a `practice` with a sentence of `why`), and `runs_on`, `cost` and `interval`; an item with
  `runs_on: source` a `level`; a Lawful item `jurisdictions` and a `law` or `regulator` source; every cited URL an entry
  in the pack's `sources.lock.json`; every changelog entry dated 2026-12-12 or later a `change`. An item that has only
  the pre-v1 `sources:` list (no `basis`) is an error, not a deprecation. `applies_when.dependency` is the one older
  field that only warns (it is still read): name the framework in `stacks`.
  Migration: add `area` to pack.yml; move each item's `sources:` into `basis: { kind: source, sources: [...] }` with a
  `type` per source (`law`, `regulator`, `spec`, `official-docs`), or write `basis: { kind: practice, why: ... }`; add
  `runs_on`, `cost` (`model` for anything that asks the AI judge) and `interval` (and `level` for repo items); run
  `standards sources --add --pack <id>` to write `sources.lock.json`; run `standards validate` until it is clean.
- **`ai()` throws `AiNotDeclared` for an item without `cost: model`** (behaviour change: it used to call the model for
  any item). `runCheck` turns the throw into an `error` result, so such an item never passes; `standards validate`
  flags it earlier from the item's code. On an anonymous scan it also holds its share of the daily AI budget before it
  calls the model (`AiBudgetSpent`, an `error` with the reason `budget`, when none is left). Migration: set `cost: model` in the item.yml of every item whose check is an
  `ai` check or whose script imports `ai` from `just-standards/sdk`.
- **The private-address guard is on for every check** (behaviour change). `get`, `timed` and the browser refuse
  any host that is, or resolves to, a private, loopback, link-local, CGNAT or reserved address, on every redirect hop,
  so a pack's test that serves fixtures on `localhost` gets an `error` where it got a result. Migration: set
  `STANDARDS_PRIVATE_HOSTS=*` (or a comma-separated list of the hosts) in the test process only, as this repo's
  bunfig.toml test preload (`engine/core/env/test-preload.ts`) does; importing the SDK's testing helpers never turns the
  guard off, and it is never set in production.
- **Item keys removed without an alias**: their saved results, waivers and `std:` labels don't carry over. `accessibility/axe` is split by WCAG success criterion into nine
  items: `contrast`, `control-names`, `image-alternatives`, `form-labels`, `markup`, `focusable-content`, `media`,
  `target-size` and `input-purpose` (all `accessibility/…`). `legal-eu/adr` (and its old alias `eu-consumer/adr-info`)
  is now `lawful-sk/adr`, Slovak law, which only a business that adopts `lawful-sk` gets. Migration: replace the old key
  with the new ones in `requires`, waivers and labels, adopt `lawful-sk` where Slovak ADR applies, and re-run the checks.
- **`atLeast(version, since)` from `just-standards/sdk/next` takes a list and its meaning changed.** `since` is a
  release (`'16.0.0'`) or the first prerelease of each channel that had the feature, all of one release
  (`['15.0.0-canary.171', '15.0.0-rc.1']`). It used to be a plain semver comparison, which orders prereleases by their
  tag's name (`rc` after `canary`), not by time: `atLeast('15.0.0-rc.1', '15.0.0-canary.171')` was true, though the rc
  channel was cut months before canary.171 and may lack the feature. Now a prerelease of that release counts only from
  the first one named for its own channel, and a channel not named never does, so that call is false; a later release
  (`15.0.1`, `16.0.0`) is still true, and an unknown version still counts as the latest. A single string `since` keeps
  working. Migration: where a feature arrived in prereleases, pass the first canary and the first rc that had it.
- **`versionOf(app, co)` from `just-standards/sdk/next` keeps the prerelease tag** of the range it reads
  (`^15.0.0-canary.53` gives `15.0.0-canary.53`, where it gave `15.0.0`), so a canary or rc app is compared as the
  prerelease it is. A tag after a partial version (`15-rc`) names no version and is dropped, as before.

### Added

- **`just-standards/sdk/secrets`** (additive), for checks that read config and example files. `placeholder(value,
  markers?)`: whether a value is a blank to fill by its whole shape (empty; `${VAR}`, `<your key>`; or only words, short
  numbers, fill characters such as `xxxx` and punctuation, with one whole word or fill that says it is a blank:
  `your-32-character-secret-goes-here`, `sk_test_xxxxxxxx`), never by a word inside a random run; a word with a
  number after it (`Secret123`) is a chosen password unless a part of it is a marker (`ChangeMe123`), and digits
  counted out (`123456`) are a blank only beside a marker; `markers` adds words the caller reads as a blank. `literal(value)`:
  a shell default (`${VAR:-x}`) read as its value `x`. `urlPasswords(line, any?)` and `realPassword`: the passwords in
  database URLs (any scheme with `any`) and whether one may be real (not a placeholder, not on loopback only, not an
  obvious fake, one short word or a placeholder with a number on private names such as `supabase_db`, reserved or placeholder hosts only); `reservedHost`, `placeholderHost`, `madeUpPassword`.
- **`AXE_TAGS` and `isPreview` from `just-standards/sdk`** (additive): the axe-core tags the engine runs (WCAG 2.2 A
  and AA), which an `axe` expectation's rules can come from; and whether a URL is a deploy preview, whose own `noindex`
  (set by the host) says nothing about production.
- **`standards sources --add --pack <id> --from-file <saved.html> --url <cited url>`** (additive): locks a source
  whose site answers automated reads with a bot challenge (EUR-Lex's 202), from the page the owner saved in their own
  browser ("Webpage, HTML Only"). The hash is computed from the file as from a fetched page; the lock entry says
  `via: "saved-page"` and `saved_at` (the file's date). It refuses a URL no item of the pack cites, an MHTML or
  "Webpage, Complete" save, a file whose canonical, `og:url` or saved-from URL names another page (or names none, off
  EUR-Lex), an EUR-Lex file without the document's header (`<CELEX> — <LANG> — <date>`) or in another language, a
  file without the cited `#fragment` and a file dated in the future. `standards sources` still fetches such a source:
  blocked again, it reports `blocked …, kept from saved page dated <date>`; changed, it notes the entry came from a
  saved page. packs/README.md, "A source its site blocks".

### Other changes

- **`refusals: judge` on a browser check** (additive, `item.yml`): the visits of pages that refused the checker (401, 403,
  429) or that a firewall answered with a challenge go to the item's `script` as they came back, for an item whose finding
  is the refusal itself (`ai-visibility/reachable`). Left out (or `error`), such a page is couldn't measure, as before.
  `judge` needs a `script` and takes no `expect`: the schema refuses either, so `standards validate` does.
- **`firewallOf`, `challengedBy`, `challengeMarked`, `mitigation`, `bypassed`** from `just-standards/sdk/firewall`
  (additive), the engine's own: the firewall that says in a header of its own that it answered (Vercel's or Cloudflare's
  mitigation header, DataDome's challenge id, Sucuri's block; never a CDN's server header), the firewall that marked its
  answer a challenge, whether it did, the raw mitigation value, and whether requests to a URL carry its site's bypass
  secret. The engine's browser visit, HTTP checks and cloaking comparison read them; their results are unchanged.
- **`checkItem(key, url, { asset, wsDir })`** from `just-standards/sdk/testing/browser` (additive options): fields for the
  website asset (a `check_bypass` name) and the workspace whose `secrets.yml` holds its value.
- **`publicBody(url, html)`** from `just-standards/sdk/legal` (additive): whether a site is a public body's, and what
  says so: a host in a listed government zone (`gov.uk`, `gov.sk`, `gv.at`, `gouv.fr`, `gob.mx`, `go.jp`, `admin.ch`,
  `bund.de`, `europa.eu`, `.gov`, `.mil`), or its JSON-LD naming as who runs it only `GovernmentOrganization`s (the WebSite's or
  WebPage's publisher or copyright holder, else the organizations at the top level of its blocks; never what a page is
  `about`); undefined otherwise, and when they disagree.
- **`legalNames(text, brands?)`** (additive argument): a name in lower case before its legal form (`bergfex GmbH`)
  counts from the first of its words that is one of `brands` on (a generic host label such as `shop` or `app` is none);
  without them the result is unchanged. `Société anonyme`, `Société
  par actions simplifiée`, `Sociedad Anónima` and `Sociedad Limitada` are legal forms (behaviour change).
- **`companyIds` reads more register labels** (behaviour change): `Company ID`, `Company code`, `Company registration
  ID` and `code`, `Registered (company) number`, `Registry code`, `Registrikood`, `Business ID`, `Įmonės kodas` and
  `Firmenbuchnummer` (as `Firmenbuch`), as a sentence starts them, in Title Case or in capitals (never `Order ID No.`);
  an Austrian `FN` with its check letter (`293157p`), `RCS de Paris sous le n° …`, and a Czech IČO grouped `031 27 371`.
  No label's number counts after "order", "booking" or "your", or before "of your order". `lawful-eu/company` and
  `lawful-eu/privacy` read them.
- **`legalPages` picks the imprint by what names it** (the ranking is the engine's `rankedLegalLinks`; a link that
  says only "Legal", or a path `/legal`, names an imprint) (behaviour change): a link whose text names an imprint or legal
  notice (`Impressum`, `Legal notice`, `Mentions légales`, `Aviso legal`…), else one whose path ends in such a segment
  (`/imprint`, `/impressum.html`), else an about page by the link's whole text (`About us »`) or its last path segment
  (`/about-us`, `/o-nas.html`). It took
  the first link whose text or path held `about` or `impressum` anywhere: an article, `/impressum/autor-1`. `IMPRINT`
  is unchanged. `lawful-eu/company` and `lawful-de/dispute-resolution` read the imprint.
- **A refusal of the checker is couldn't measure, never not met** (behaviour change). `refused(status, headers?)` and
  `refusal(response)` from `just-standards/sdk/firewall` (additive): whether the host refused the checker (a 401, 403 or
  429, or an error a firewall marks as a challenge), and why, for the evidence. `challenged` is unchanged: it still
  names only a firewall's challenge or a 429. In the engine, the `browser`, `crawl` and `http` kinds and `follow` now
  report a refused page as `error` (a refused page of a sample leaves it, named in the evidence) where a plain 403 was
  `fail`; an `http` request whose item asks for that very status is still judged. Only a 429 or a challenge is asked once
  more after a backoff (`turnedAway`, unchanged): a plain 401 or 403 is the host's final answer.
- **`merged` in item.yml**, for an item that other items were merged into (not just moved): it lists those of its
  `aliases` that were other items (`merged: [code-quality/no-env, repo/no-env]` on `security-source/tracked-secrets`).
  They still resolve like any alias (results, `requires`, labels, `--item`, a pack that adopted them), but a waiver saved
  under one no longer waives the item (it waived a narrower check), and a pass saved under one never counts as the
  item's, even at the same version: the cell is checked, and `standards validate` names each such waiver as dropped. A
  merged key that isn't among the item's aliases fails loading. `standards workspace --json` lists them as `merged`,
  and the web app drops their waivers and switches-off when it renames stored keys.
- **`imagesOf` reads a `srcset` as the HTML standard does** (behaviour change): its first URL is no longer cut at the
  first comma, so a Cloudinary URL (`/upload/w_100,h_100/a.jpg 1x, …`) stays whole and `src` is that URL, not
  `/upload/w_100`. The packs that use it (`accessibility/alt-text`, `content/broken-images`, `sharing`) pass unchanged.
- **`srcsetUrls(srcset)`** from `just-standards/sdk/site` (additive): every URL a `srcset` names, by the standard's
  "parse a srcset attribute": candidates with no space after the comma, commas inside a URL kept, descriptors skipped
  (the first `)` ends a parenthesis).
- **New helpers** (additive; every existing export is unchanged):
  - `languageWords(text, a, b)` from `just-standards/sdk/language`: how many words of a text only `a` explains and how
    many only `b` does, by their common words the other doesn't share, every occurrence counted: the same evidence for
    both. It weighs how much of a page each language writes, where `detectLanguage` tells which reads clearest. Throws
    on a language the detector doesn't know. `detectLanguage` is unchanged.
  - `pngPixels(bytes)` and the type `Pixels` from `just-standards/sdk/image`: the RGBA pixels of an 8-bit RGB or RGBA
    PNG without interlace, as Chromium's screenshots are; throws on any other PNG.
  - `lookup(name, type)` and the type `DnsType` from `just-standards/sdk`: DNS records over DNS-over-HTTPS. A resolver
    that can't answer (SERVFAIL, REFUSED) throws instead of returning no records; the `dns` check kind reports it as
    `error`, not as a missing record.
  - `ownJsonLdNodes(html)`, `isNested(node)` and `NESTED` from `just-standards/sdk/text`: the page's own JSON-LD
    nodes (top level, `@graph`, `mainEntity`), and how to tell a node `jsonLdNodes` found nested.
  - `fakeJudge(...answers)` from `just-standards/sdk/testing/judge`: a stand-in for the AI judge in tests.
  - `site(...).ctx(path, item)` takes the item's fields a check reads, such as `{ cost: 'model' }`.
  - `just-standards/sdk/lockfiles`: the exact versions a lockfile pins (`parseLockfile`, `readLockfile`, `lockfilesFor`,
    `lockfilesOf`, `LOCKFILES`, `markDev`) and the package.json files that ask for them (`manifestsOf`,
    `productionRoots`, `NESTED_SKIP`), read without installing anything. Moved from the code-quality pack, as the
    security-source pack reads lockfiles too.
  - `perPayloadAppOrNa(ctx, each)`, the type `Applies` and `callArgs(code, name)` from `just-standards/sdk/payload`:
    `perPayloadApp` where an app may not apply (`na` when none does, never a pass), and the `{…}` argument of each call
    to a function. Moved from the payload pack, as the security-source pack's `secret` uses them too.
- **`manual`, a fifth result state.** A check may return `{ state: 'manual', evidence }` when automation can't decide;
  the evidence says what a person must look at. It counts in neither X nor Y, never blocks the items that `requires` it,
  and a fix run doesn't send its worker back for it. Code that switches over `Outcome['state']` exhaustively needs a
  `manual` case.
- **`Outcome.reason`.** `budget` on an `error` when the daily AI budget is spent ("AI checks paused today"),
  `jurisdiction` on an `na` when the item's jurisdiction wasn't detected on the site.
