# just-standards-runner

Connects a machine (your laptop, a build box) to the [just-standards](https://just-standards.vercel.app) web app. Once connected, the web app shows the machine as online, which Claude Code profiles it has and which of your repos are checked out on it. Later versions also run fixes there.

It needs [Bun](https://bun.sh).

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

## What it sends

Each heartbeat sends:

- the runner's version and the platform;
- your Claude Code profiles: each `~/.claude` and `~/.claude-*` folder, its label, whether it is signed in, and the account's email address;
- your git checkouts under `RUNNER_SCAN_ROOTS` (default `~/Projects`, up to three levels deep): the GitHub `owner/name` of each `origin` and its path, written with `~`.

It never sends tokens, credentials or the contents of any file. To find the profiles and checkouts it reads folder names, the `oauthAccount` email in `.claude.json`, and the `origin` URL in each repo's git config.

## Settings

| Variable             | Default                           |                                        |
| -------------------- | --------------------------------- | -------------------------------------- |
| `JUST_STANDARDS_URL` | `https://just-standards.vercel.app` | the web app to connect to            |
| `RUNNER_CONFIG_DIR`  | `~/.config/just-standards-runner` | the config, the last heartbeat, the log |
| `RUNNER_SCAN_ROOTS`  | `~/Projects`                      | comma-separated folders searched for checkouts |
