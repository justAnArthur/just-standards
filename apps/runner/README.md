# just-standards-runner

Connects a machine (your laptop, a build box) to the [just-standards](https://just-standards.vercel.app) web app. Once connected, the web app shows the machine as online, which Claude Code profiles it has and which of your repos are checked out on it, and the fixes and check runs you start in the web app run there, with your Claude Code.

It needs [Bun](https://bun.sh). The just-standards CLI that fix runs use comes with it (the [`just-standards`](https://www.npmjs.com/package/just-standards) package is a dependency, run with the same Bun), so there is nothing else of just-standards to install. Fix runs also need Claude Code (2.1.299 or later, or the fix is left unreviewed), and `gh` signed in to GitHub: the fix opens its pull request from this machine.

## Connect

```bash
bun add -g just-standards-runner
```

```bash
just-standards-runner connect
```

Install it, rather than run it with `bunx`: inside a repo, `bunx` starts whatever program of that name the repo has in its `node_modules`. The installed command starts outside the folder you are in, so nothing there changes what it runs. Keep relative folders such as `node_modules/.bin` out of your `PATH`: with one, the shell itself starts the repo's program of that name. On Windows it needs an `sh` on `PATH` (Git for Windows has one); that isn't tested.

It prints a code and a link. Open the link while signed in to the web app and approve the code. The runner then saves the machine's token in `~/.config/just-standards-runner/config.json`, readable only by you (mode 600). `--name <name>` sets the name the web app shows; the default is the host name.

## Trust the repos that may run here

A repo's linter, its scripts and Claude Code's tools on it run on this computer as you. They can read what you can: your `gh`, npm and Claude Code sign-ins too. So no repo runs here until you mark it, on this computer:

```bash
just-standards-runner trust acme/site                 # in a checkout, without a name: that repo
just-standards-runner trust pack acme/packs@1a2b3c4   # a private pack source: shows the commit, then asks
just-standards-runner trust list
just-standards-runner untrust acme/site               # or: untrust pack acme/packs
```

**What marking a repo lets happen** (one mark covers its checks and its fixes):

- Its linter, its scripts and the code of its dependencies run here, as they are in its default branch: whatever is merged there later, too.
- Fixes of it run Claude Code here, with your GitHub access.
- **Whoever controls the web app can make Claude run commands on this computer while it fixes a marked repo.** This holds even if you never start a fix yourself: the app can start one, and it answers Claude Code's questions. That holds for a repo you only want checked too, so mark only where you accept this.
- A fix can push to any repo you can push to.
- Its code runs as you, so it could mark other repos by changing the runner's files.
- A copy of it stays on disk, with the work of its fixes (below).

**What a mark is:**

- A check run or a fix that needs a repo or a pack source you haven't marked is refused before anything of it is cloned. The refusal names each one and the command that marks it. The packs that come with just-standards need no mark.
- The web app can't set a mark, and nothing in a repo that isn't marked can. The marks are in `~/.config/just-standards-runner/trusted.json`, readable only by you.
- A mark is of GitHub's own number of the repo and of its owner. A rename keeps it. After a transfer you're asked again, and a fork, or another repo under an old name, isn't marked. GitHub is asked again right before the repo's own programs run.
- Only commits that GitHub has in the repo's default branch run. Code from a pull request doesn't, a fork's included, until it is merged.
- Everything runs in copies the runner makes from GitHub, in `~/.local/share/just-standards-runner`. Your checkouts are never worked in.
- A pack source is marked at one commit. A newer one is asked about again.

## Keep it online

```bash
just-standards-runner start
```

This sends a heartbeat every 30 seconds (or as often as the web app asks) until you stop it. It logs one line each time something changes: online, presets updated, an error (it then retries with backoff). It stops if the web app disconnects the machine. A GitHub or npm token in the shell you start it from isn't used, and the runner starts over without it: use `gh auth login`.

Between heartbeats it asks the web app every 5 seconds for a fix run started for this machine, and runs one at a time:

1. It writes an engine workspace for the business under `RUNNER_DATA_DIR`: the asset at the runner's own copy of its repo, the worker preset you picked, and the business's pack sources, cloned at the commits you marked, with your git credentials. The preset's Claude Code profile has to be one of this machine's.
2. It checks the items on the repo's default branch, fetched from GitHub now, and says which commit that is. Your checkout isn't read or changed, whatever is uncommitted there; only your name and email for commits are taken from it. Then it runs `standards fix … --interactive` (the CLI installed with the runner, or `STANDARDS_BIN`), which works in a new git worktree of that copy, from the same commit, and opens a pull request with your `gh` sign-in. No worktree and no checkout is made of a tree whose `.lfsconfig` names a server outside GitHub, here or in a check run.
3. It sends what Claude Code prints to the web app, where you follow the run. When Claude Code asks to use a tool its preset doesn't allow, you answer Allow or Deny there; the runner passes the answer on, and never another command than the one Claude Code asked about. Stop in the web app stops the run.

It also takes your check runs, so they don't use Vercel Sandbox. While this machine is online, a check run you start in the web app comes here instead, whether you own the business's GitHub account or are a member of it, unless one of the business's pack sources isn't trusted. The nightly check always runs in Vercel Sandbox. When a run of yours goes to Vercel Sandbox anyway, its page says why. Between fix runs, one at a time:

1. It writes the engine workspace in a folder of its own under `RUNNER_DATA_DIR/checks/`, with the pack sources cloned at their commits.
2. It checks each website first, alone, with that website's own bypass secret. Only an owner's machine gets bypass secrets: on a member's machine a website is checked without, and its log and failed cells say the site's firewall may block the checks.
3. For each repo it makes a fresh clone of the default branch from GitHub, never using your checkout. Its git hooks don't run.
4. It runs `standards check --json` for each asset with your own Claude Code login and sends each line to the web app, which shows the run as running on your Mac. A check gets only `PATH`, `HOME`, your user, the temp folder, the locale, Claude Code's config folder, where a browser is and whether it starts without its sandbox (`STANDARDS_CHROMIUM_NO_SANDBOX`, `CHROME_DEVEL_SANDBOX`), and the run's own tokens: none of the runner's other environment, and no `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` (the repo's own code runs there). `STANDARDS_CHECKER` isn't passed either: a name set in the runner's environment is dropped without a word, and check runs send the default one. Claude items use your own Claude Code login (its config folder and the keychain) and need Claude Code 2.1.299 or newer: with an older one they say to update it, and cost nothing. A sign-in set only in Claude Code's `settings.json` (`apiKeyHelper`, `env`) isn't used: the judge loads no settings file.
5. Last, where an item runs the repo's own linter or tsc, it installs the dependencies as the lockfile pins them, with install scripts off, and checks those items. By then nothing of the run holds a token: the repo's settings and programs get none, in their environment or in another process's. Private packages are fetched for the install by the runner, which keeps the token to itself. These programs still run as you, as they do when you work on the repo: they can read what you can, your `gh`, npm and Claude Code sign-ins included, so "no token" means that none is passed to them.
6. To an owner's machine the web app sends only tokens scoped to the run: a read-only token for the business's repos, the GitHub App's packages token, clone tokens for private pack sources, and each website's bypass secret. To a member's machine it sends none of these: the runner reads the repos, private pack sources and packages with your own git and `gh` sign-in (`gh auth login`), and a repo or source your GitHub account can't read fails that part of the run, saying so. The web app never sends its own PageSpeed key or packages token. The install uses the App's packages token and what your own `~/.npmrc` signs in to together, the token winning for the same host, and reads through them only the packages the lockfile names. That limit is no boundary: the repo writes its lockfile, so it can name any private package those sign-ins can read. Without the App's packages token, private packages are read with this machine's own `gh` sign-in and installed with what your own `~/.npmrc` signs in to; a package of another private registry fails the install, saying which. A proxy with a sign-in in its address isn't passed to a repo's installs, and the install's note says which variable. The PageSpeed items use `PSI_KEY` from the runner's environment, or Google's shared keyless quota (a website's log says so).
7. It deletes the folder and all in it when the run ends, however it ends: stopping the runner (SIGTERM, Ctrl-C) cleans up first, and a runner that was killed removes what was left when it starts again. A runner before 0.8 made its worktrees of your checkouts: the entries such a run left there go then too. Only entries that point into the runner's data folder are removed, and your own worktrees' entries stay.

The browser checks need a Chromium: Google Chrome, or the build that Playwright installs (`bunx playwright-core install chromium-headless-shell`, run in your home folder, not in a repo). Chromium starts with its own sandbox; on Linux that needs user namespaces, and where they are missing the browser checks fail saying so. Where Chromium's setuid sandbox helper is installed, `CHROME_DEVEL_SANDBOX` names it. Only in a container that is itself the boundary, set `STANDARDS_CHROMIUM_NO_SANDBOX=1` in the runner's environment. `service install` keeps both, `STANDARDS_CHROMIUM`, `PLAYWRIGHT_BROWSERS_PATH` and `STANDARDS_BIN` from the shell it is run in: set them there first.

To have it run in the background and start again at login, install the service. This is opt-in:

```bash
just-standards-runner service install
```

Run it again after you update the runner or change what the service keeps: it replaces the service and restarts it, which stops a run under way.

The service is a launchd LaunchAgent on macOS (`~/Library/LaunchAgents/dev.justanarthur.standards-runner.plist`) and a systemd user unit on Linux (`~/.config/systemd/user/just-standards-runner.service`). Its log is `~/.config/just-standards-runner/runner.log`. Windows has no service, so keep `start` running in a terminal there.

```bash
just-standards-runner status              # the connection, the last heartbeat, the service
just-standards-runner service uninstall   # stop and remove the service
just-standards-runner disconnect          # delete the token (and remove the service)
```

## The copies it keeps

A fix works in the runner's own copy of the repo, in `~/.local/share/just-standards-runner/repos/<GitHub's number of it>`. The copy has the whole history, and each fix adds a worktree with its own installed dependencies, often several hundred MB.

- Once an hour, when no run is under way, the runner removes the worktrees of fixes whose pull request was merged or closed, if GitHub has the commits they are at, and of fixes that changed nothing.
- It keeps a worktree that holds anything else: changes nobody committed, or files git ignores, such as a `.env` or your notes. Only what an install or a build makes again goes with it (`node_modules`, `.next`, `dist` and the like). Commits that a later one replaced (`git commit --amend`) count as replaced.
- After a fix that failed, the run says where its work is.
- `just-standards-runner untrust acme/site` offers to delete the whole copy. It first names everything in it that GitHub may not have: commits on any branch, tag or none, stashed and uncommitted changes, a rebase or merge that isn’t finished, ignored files. It also says what it couldn't look into. Without your yes, the copy stays, and the same command asks again.

## Bypassing permissions

A worker preset in the web app can choose **Bypass**: the fix runs every tool without asking. That only happens on a machine whose owner allowed it there. Elsewhere the app is asked instead. So it is for a preset's allow rule that isn't known to be narrow: `Bash(bun *)`, `Bash(make *)`, or a file tool without a path in the repo. `Bash(git commit:*)`, `Bash(bun run lint)` and `Edit(src/**)` are kept. This list stops slips in a preset. It is no protection from a web app in somebody else's hands, which answers those questions itself:

```bash
just-standards-runner bypass on       # presets that bypass permissions run unchecked here
just-standards-runner bypass off      # the default: they ask in the app instead, as Accept edits does
just-standards-runner bypass status
```

The setting lives in this machine's config, and a running runner picks it up at its next fix.

## What it sends

Each heartbeat sends:

- the runner's version, the platform, and that it runs check runs;
- your Claude Code profiles: each `~/.claude` and `~/.claude-*` folder, its label, whether it is signed in, and the account's email address;
- what you marked as trusted: each repo's name and GitHub number, and a pack source's commit;
- your git checkouts under `RUNNER_SCAN_ROOTS` (default `~/Projects`, up to three levels deep): the GitHub `owner/name` of each `origin` and its path, written with `~`.

During a fix run it also sends what Claude Code and the reviewer print (their messages, the tools they call and what those return), the checks' results and the run's record. During a check run it sends what `standards check --json` prints, and the tail of its errors.

It never sends tokens or credentials, and outside a fix or check run it sends no file contents. To find the profiles and checkouts it reads folder names, the `oauthAccount` email in `.claude.json`, and the `origin` URL in each repo's git config. A checkout whose `.git` file or `.git/config` is a link isn't read, and the runner's log says which.

## Settings

| Variable             | Default                           |                                        |
| -------------------- | --------------------------------- | -------------------------------------- |
| `JUST_STANDARDS_URL` | `https://just-standards.vercel.app` | the web app to connect to            |
| `RUNNER_CONFIG_DIR`  | `~/.config/just-standards-runner` | the config, the last heartbeat, the log |
| `RUNNER_SCAN_ROOTS`  | `~/Projects`                      | comma-separated folders searched for checkouts |
| `RUNNER_DATA_DIR`    | `~/.local/share/just-standards-runner` | fix runs' workspaces, records and logs, and the runner's own copies of the repos it fixes; runs' folders while they run. The runner keeps it and the copies readable by you alone (0700) |
| `PSI_KEY`            | none                              | this machine's PageSpeed Insights key for check runs. `service install` puts it in the service's environment: the shell's, else the one the installed service already had, so a reinstall keeps it. The plist or unit is then readable by you alone (0600). To drop a kept key: `just-standards-runner service uninstall`, then `service install` from a shell without `PSI_KEY` |
| `STANDARDS_BIN`      | the `just-standards` installed with the runner | the just-standards CLI fix runs use: a path, or a name on PATH (e.g. a checkout's `engine/cli/standards.ts`) |
