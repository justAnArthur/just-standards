# just-standards-runner

Connects a machine (your laptop, a build box) to the [just-standards](https://just-standards.vercel.app) web app. Once connected, the web app shows the machine as online, which Claude Code profiles it has and which of your repos are checked out on it, and the fixes and check runs you start in the web app run there, with your Claude Code.

It needs [Bun](https://bun.sh). The just-standards CLI that fix runs use comes with it (the [`just-standards`](https://www.npmjs.com/package/just-standards) package is a dependency, run with the same Bun), so there is nothing else of just-standards to install. Fix runs also need Claude Code (2.1.299 or later, or the fix is left unreviewed), and `gh` signed in to GitHub: the fix opens its pull request from this machine.

## Connect

```bash
bunx just-standards-runner connect
```

It prints a code and a link. Open the link while signed in to the web app and approve the code. The runner then saves the machine's token in `~/.config/just-standards-runner/config.json`, readable only by you (mode 600). `--name <name>` sets the name the web app shows; the default is the host name.

## Keep it online

```bash
just-standards-runner start
```

This sends a heartbeat every 30 seconds (or as often as the web app asks) until you stop it. It logs one line each time something changes: online, presets updated, an error (it then retries with backoff). It stops if the web app disconnects the machine.

Between heartbeats it asks the web app every 5 seconds for a fix run started for this machine, and runs one at a time:

1. It writes an engine workspace for the business under `RUNNER_DATA_DIR`: the asset at your checkout of its repo, the worker preset you picked, and the business's trusted pack sources, cloned at their commits with your git credentials.
2. It checks the items, then runs `standards fix … --interactive` (the CLI installed with the runner, or `STANDARDS_BIN`), which works in a new git worktree of your checkout and opens a pull request.
3. It sends what Claude Code prints to the web app, where you follow the run. When Claude Code asks to use a tool its preset doesn't allow, you answer Allow or Deny there; the runner passes the answer on. Stop in the web app stops the run.

It also takes your check runs, so they don't use Vercel Sandbox. While this machine is online, a check run you start in the web app comes here instead, whether you own the business's GitHub account or are a member of it, unless one of the business's pack sources isn't trusted. The nightly check always runs in Vercel Sandbox. When a run of yours goes to Vercel Sandbox anyway, its page says why. Between fix runs, one at a time:

1. It writes the engine workspace in a folder of its own under `RUNNER_DATA_DIR/checks/`, with the pack sources cloned at their commits.
2. It checks each website first, alone, with that website's own bypass secret. Only an owner's machine gets bypass secrets: on a member's machine a website is checked without, and its log and failed cells say the site's firewall may block the checks.
3. For each repo it makes a fresh checkout of the default branch, never your working tree: a worktree of your checkout of it under `RUNNER_SCAN_ROOTS` (fetched first), or a clone. Where an item runs the repo's linter or tsc, it installs the dependencies as the lockfile pins them, with install scripts off.
4. It runs `standards check --json` for each asset with your own Claude Code login and sends each line to the web app, which shows the run as running on your Mac. A check gets only `PATH`, `HOME`, your user, the temp folder, the locale, Claude Code's config folder, where a browser is, and the run's own tokens: none of the runner's other environment, and no `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` (the repo's own code runs there). Claude items use your own Claude Code login (its config folder and the keychain) and need Claude Code 2.1.299 or newer: with an older one they say to update it, and cost nothing. A sign-in set only in Claude Code's `settings.json` (`apiKeyHelper`, `env`) isn't used: the judge loads no settings file.
5. To an owner's machine the web app sends only tokens scoped to the run: a read-only token for the business's repos, the GitHub App's packages token, clone tokens for private pack sources, and each website's bypass secret. To a member's machine it sends none of these: the runner reads the repos, private pack sources and packages with your own git and `gh` sign-in (`gh auth login`), and a repo or source your GitHub account can't read fails that part of the run, saying so. The web app never sends its own PageSpeed key or packages token. Without the App's packages token, private packages are read with this machine's own `gh` sign-in and installed with your own npm config. The PageSpeed items use `PSI_KEY` from the runner's environment, or Google's shared keyless quota (a website's log says so).
6. It deletes the folder, the worktrees and their `node_modules` when the run ends, however it ends: stopping the runner (SIGTERM, Ctrl-C) cleans up first, and a runner that was killed removes what was left when it starts again.

The browser checks need a Chromium: `bunx playwright-core install chromium-headless-shell`, or Google Chrome.

To have it run in the background and start again at login, install the service. This is opt-in:

```bash
bun add -g just-standards-runner
just-standards-runner service install
```

The service is a launchd LaunchAgent on macOS (`~/Library/LaunchAgents/dev.justanarthur.standards-runner.plist`) and a systemd user unit on Linux (`~/.config/systemd/user/just-standards-runner.service`). Its log is `~/.config/just-standards-runner/runner.log`. Install the runner globally first: `bunx` unpacks it into a temporary folder that the service can't rely on. Windows has no service, so keep `start` running in a terminal there.

```bash
just-standards-runner status              # the connection, the last heartbeat, the service
just-standards-runner service uninstall   # stop and remove the service
just-standards-runner disconnect          # delete the token (and remove the service)
```

## Bypassing permissions

A worker preset in the web app can choose **Bypass**: the fix runs every tool without asking. That only happens on a machine whose owner allowed it there, so the web app alone can never make a run unchecked on your computer:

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
- your git checkouts under `RUNNER_SCAN_ROOTS` (default `~/Projects`, up to three levels deep): the GitHub `owner/name` of each `origin` and its path, written with `~`.

During a fix run it also sends what Claude Code and the reviewer print (their messages, the tools they call and what those return), the checks' results and the run's record. During a check run it sends what `standards check --json` prints, and the tail of its errors.

It never sends tokens or credentials, and outside a fix or check run it sends no file contents. To find the profiles and checkouts it reads folder names, the `oauthAccount` email in `.claude.json`, and the `origin` URL in each repo's git config.

## Settings

| Variable             | Default                           |                                        |
| -------------------- | --------------------------------- | -------------------------------------- |
| `JUST_STANDARDS_URL` | `https://just-standards.vercel.app` | the web app to connect to            |
| `RUNNER_CONFIG_DIR`  | `~/.config/just-standards-runner` | the config, the last heartbeat, the log |
| `RUNNER_SCAN_ROOTS`  | `~/Projects`                      | comma-separated folders searched for checkouts |
| `RUNNER_DATA_DIR`    | `~/.local/share/just-standards-runner` | fix runs' workspaces, records and logs; check runs' folders while they run |
| `PSI_KEY`            | none                              | this machine's PageSpeed Insights key for check runs. `service install` puts it in the service's environment: the shell's, else the one the installed service already had, so a reinstall keeps it. The plist or unit is then readable by you alone (0600). To drop a kept key: `just-standards-runner service uninstall`, then `service install` from a shell without `PSI_KEY` |
| `STANDARDS_BIN`      | the `just-standards` installed with the runner | the just-standards CLI fix runs use: a path, or a name on PATH (e.g. a checkout's `engine/cli/standards.ts`) |
