#!/usr/bin/env bun
// The runner's CLI: pairs this machine with the web app, keeps its heartbeat, and installs the opt-in service.
import { hostname as osHostname, tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { api, ApiError, Disconnected, type Fetch, type Platform } from './api/index.ts'
import { clearConfig, configPath, logPath, readConfig, readState, writeConfig, writeState } from './config/index.ts'
import { env, settings, tildify, type Settings } from './env/index.ts'
import { bunExec, cleanLeftovers, type Exec, runCheckJob } from './checks/index.ts'
import { bunGit, bunSpawn, type Git, runJob, type Spawn } from './jobs/index.ts'
import { checkouts, profiles } from './machine/index.ts'
import {
  install,
  installedEnvironment,
  runCommand,
  service,
  status as serviceStatus,
  uninstall,
  unsupported,
  type RunCommand,
  type Service,
} from './service/index.ts'

export const version: string = pkg.version

/** Everything the CLI touches outside its own files, injectable for tests. */
export interface Deps {
  env: Record<string, string | undefined>
  fetch: Fetch
  run: RunCommand
  out: (line: string) => void
  err: (line: string) => void
  sleep: (ms: number) => Promise<void>
  now: () => Date
  platform: NodeJS.Platform
  hostname: string
  uid: number
  /** The program and script a service runs. */
  bunPath: string
  cliPath: string
  /** How fix and check runs start `standards`, git and package managers. */
  spawn: Spawn
  git: Git
  exec: Exec
  which: (program: string) => string | null
}

const defaults = (): Deps => ({
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  run: runCommand,
  out: line => console.log(line),
  err: line => console.error(line),
  sleep: ms => Bun.sleep(ms),
  now: () => new Date(),
  platform: process.platform,
  hostname: osHostname(),
  uid: process.getuid?.() ?? 0,
  bunPath: process.execPath,
  cliPath: import.meta.path,
  spawn: bunSpawn,
  git: bunGit,
  exec: bunExec,
  which: program => Bun.which(program),
})

const help = `just-standards-runner ${version}: connects this machine to the just-standards web app.

Usage:
  just-standards-runner connect [--name <name>]   pair this machine with your account (opens a code to approve)
  just-standards-runner start                     keep this machine online and run the fixes started for it, in this terminal
  just-standards-runner status                    the connection, the last heartbeat and the service
  just-standards-runner service install           run \`start\` in the background at login (launchd or systemd)
  just-standards-runner service uninstall         stop and remove the background service
  just-standards-runner service status            whether the background service is installed and running
  just-standards-runner bypass on|off|status      let presets that bypass permissions run unchecked on this machine (off by default)
  just-standards-runner disconnect                forget this machine's token (and remove the service)

Environment:
  JUST_STANDARDS_URL   the web app (default https://just-standards.vercel.app)
  RUNNER_CONFIG_DIR    the runner's config, state and log (default ~/.config/just-standards-runner)
  RUNNER_SCAN_ROOTS    comma-separated folders searched for git checkouts (default ~/Projects)
  RUNNER_DATA_DIR      fix runs' workspaces and records (default ~/.local/share/just-standards-runner)
  STANDARDS_BIN        the just-standards CLI fix runs use, a path or a name on PATH (default: the one installed with the runner)`

/** Runs one command; resolves to the exit code: 0 done, 1 failed, 2 wrong usage. */
export async function main(argv: string[], overrides: Partial<Deps> = {}): Promise<number> {
  const deps = { ...defaults(), ...overrides }
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { name: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
    })
  } catch (error) {
    deps.err(`${error instanceof Error ? error.message : String(error)}\n\n${help}`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.version) return (deps.out(version), 0)
  const [command, sub, ...rest] = positionals
  if (values.help || !command || command === 'help') return (deps.out(help), command || values.help ? 0 : 2)

  try {
    const s = settings(env(deps.env))
    if (command === 'connect' && !sub) return await connect(s, deps, values.name)
    if (command === 'start' && !sub) return await start(s, deps)
    if (command === 'status' && !sub) return await showStatus(s, deps)
    if (command === 'disconnect' && !sub) return await disconnect(s, deps)
    if (command === 'bypass' && rest.length === 0 && (sub === 'on' || sub === 'off' || sub === 'status')) return await bypass(sub, s, deps)
    if (command === 'service' && rest.length === 0 && (sub === 'install' || sub === 'uninstall' || sub === 'status')) return await serviceCommand(sub, s, deps)
  } catch (error) {
    deps.err(`just-standards-runner: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  deps.err(`unknown command: ${positionals.join(' ')}\n\n${help}`)
  return 2
}

/** The machine's own opt-in to presets that bypass permissions: kept in its config, never set from the web app. */
async function bypass(sub: 'on' | 'off' | 'status', s: Settings, deps: Deps): Promise<number> {
  const config = await readConfig(s.configDir)
  if (!config) {
    deps.err("This machine isn't connected; run `just-standards-runner connect` first.")
    return 1
  }
  if (sub !== 'status') await writeConfig(s.configDir, { ...config, allowBypass: sub === 'on' })
  const on = sub === 'status' ? (config.allowBypass ?? false) : sub === 'on'
  deps.out(
    on
      ? 'Bypass is allowed: a fix whose preset bypasses permissions runs every tool without asking. A running runner picks this up at its next fix.'
      : 'Bypass is off: a fix whose preset bypasses permissions asks in the app instead, as Accept edits does.',
  )
  return 0
}

const apiPlatform = (platform: NodeJS.Platform): Platform => (platform === 'darwin' || platform === 'win32' ? platform : 'linux')

/** The machine name the web app shows: the host name without `.local`. */
const defaultName = (hostname: string) => hostname.replace(/\.local$/i, '').slice(0, 60) || 'this machine'

async function connect(s: Settings, deps: Deps, nameOption: string | undefined): Promise<number> {
  const name = (nameOption ?? defaultName(deps.hostname)).trim()
  if (name.length < 1 || name.length > 60) {
    deps.err('--name must be 1 to 60 characters')
    return 2
  }
  const existing = await readConfig(s.configDir).catch(() => undefined)
  if (existing) deps.out(`This machine is connected as "${existing.name}" (${existing.owner}); pairing again replaces that connection.\n`)

  const client = api(s.url, deps.fetch)
  const pairing = await client.pairStart({ name, platform: apiPlatform(deps.platform) })
  deps.out(
    [
      `To connect "${name}" to just-standards, open this page signed in, and type the code there:`,
      '',
      `    ${pairing.verificationUriComplete}`,
      '',
      `    code: ${pairing.userCode}`,
      '',
      `Waiting for approval (the code expires in ${Math.round(pairing.expiresIn / 60)} minutes)…`,
    ].join('\n'),
  )

  let interval = pairing.interval * 1000
  const deadline = deps.now().getTime() + pairing.expiresIn * 1000
  let lastProblem: string | undefined
  for (;;) {
    await deps.sleep(interval)
    if (deps.now().getTime() >= deadline) break
    let result
    try {
      result = await client.pairPoll(pairing.deviceCode)
    } catch (error) {
      // The network or the server failing for a moment doesn't end the pairing; a 4xx does.
      if (!(error instanceof ApiError) || (error.status !== 0 && error.status < 500)) throw error
      if (error.message !== lastProblem) deps.err(`${error.message}; still waiting`)
      lastProblem = error.message
      continue
    }
    switch (result.status) {
      case 'pending':
        continue
      case 'slow_down':
        interval += 5000
        continue
      case 'denied':
        deps.err('The pairing was denied in the web app; nothing was saved.')
        return 1
      case 'expired':
        deps.err('The code expired before it was approved; run `just-standards-runner connect` again.')
        return 1
      case 'approved':
        // Pairing again replaces the old connection in the app too, so it doesn't linger with a live token.
        if (existing)
          await api(existing.url, deps.fetch)
            .disconnect(existing.token)
            .catch(() => undefined)
        await writeConfig(s.configDir, { url: s.url, machineId: result.machineId, token: result.token, owner: result.owner, name })
        deps.out(
          [
            '',
            `Connected: "${name}" belongs to ${result.owner} now. Its token is in ${tildify(configPath(s.configDir), s.home)} (readable by you only).`,
            '',
            'To keep this machine online:',
            '  just-standards-runner start               keeps it running in this terminal, until you stop it',
            '  just-standards-runner service install     runs it in the background, also after you log in again (optional)',
          ].join('\n'),
        )
        return 0
    }
  }
  deps.err('The code expired before it was approved; run `just-standards-runner connect` again.')
  return 1
}

const minPollSeconds = 5
/** Between heartbeats, how often the runner asks for a fix run or a check run to do. */
const claimSeconds = 5
const maxBackoffSeconds = 300

/** The heartbeat loop: one log line per change. Returns 0 when the web app disconnected this machine. */
async function start(s: Settings, deps: Deps): Promise<number> {
  const config = await readConfig(s.configDir)
  if (!config) {
    deps.err("This machine isn't connected; run `just-standards-runner connect` first.")
    return 1
  }
  const client = api(config.url, deps.fetch)
  const log = (line: string) => deps.out(`${deps.now().toISOString()} ${line}`)
  log(`just-standards-runner ${version}: "${config.name}" heartbeats to ${config.url}`)

  let pollAfter = 30
  let online = false
  let everOnline = false
  let presets: string | undefined
  let lastError: string | undefined
  let failures = 0
  /** Until when the runner doesn't ask for fix runs, or check runs: an app without them answered 404. */
  let jobsOffUntil = 0
  let checksOffUntil = 0
  let claimError: string | undefined
  let checkClaimError: string | undefined
  /**
   * Until the next heartbeat: asks for a fix run, then for a check run, every few seconds, and runs each to its end,
   * one at a time.
   */
  const idle = async (seconds: number, found: Awaited<ReturnType<typeof checkouts>>) => {
    const until = deps.now().getTime() + seconds * 1000
    while (deps.now().getTime() < until) {
      if (deps.now().getTime() >= jobsOffUntil) {
        try {
          const job = await client.claim(config.token)
          claimError = undefined
          if (job) {
            log(`fix run ${job.id.slice(0, 8)}: ${job.items.join(', ')} on ${job.business.id}/${job.asset}`)
            await runJob(job, {
              client,
              token: config.token,
              home: s.home,
              dataDir: s.dataDir,
              standards: s.standards,
              checkouts: found,
              spawn: deps.spawn,
              git: deps.git,
              log,
              sleep: deps.sleep,
              // Read at each fix, so `bypass on|off` counts without a restart.
              allowBypass: (await readConfig(s.configDir).catch(() => undefined))?.allowBypass ?? false,
            })
            // A long run may outlast the heartbeat: beat now, then carry on.
            return
          }
        } catch (error) {
          if (error instanceof Disconnected) throw error
          // An app without fix runs answers 404: ask again in 10 minutes (it may be deploying them).
          if (error instanceof ApiError && error.status === 404) {
            if (!jobsOffUntil) log('this app takes no fix runs from machines yet; heartbeats only, asking again every 10 minutes')
            jobsOffUntil = deps.now().getTime() + 10 * 60_000
          } else {
            const message = error instanceof Error ? error.message : String(error)
            if (message !== claimError) log(`asking for fix runs failed: ${message}`)
            claimError = message
          }
        }
      }
      if (deps.now().getTime() >= checksOffUntil) {
        try {
          const job = await client.claimCheck(config.token)
          checkClaimError = undefined
          if (job) {
            log(`check run ${job.id.slice(0, 8)} of ${job.request.business.id}`)
            await runCheckJob(job, {
              client,
              token: config.token,
              home: s.home,
              dataDir: s.dataDir,
              standards: s.standards,
              checkouts: found,
              spawn: deps.spawn,
              exec: deps.exec,
              which: deps.which,
              log,
              sleep: deps.sleep,
              environment: deps.env,
              ...(s.psiKey ? { psiKey: s.psiKey } : {}),
            })
            return
          }
        } catch (error) {
          if (error instanceof Disconnected) throw error
          if (error instanceof ApiError && error.status === 404) {
            if (!checksOffUntil) log('this app sends no check runs to machines yet; asking again every 10 minutes')
            checksOffUntil = deps.now().getTime() + 10 * 60_000
          } else {
            const message = error instanceof Error ? error.message : String(error)
            if (message !== checkClaimError) log(`asking for check runs failed: ${message}`)
            checkClaimError = message
          }
        }
      }
      await deps.sleep(Math.min(claimSeconds * 1000, until - deps.now().getTime()))
    }
  }
  // A runner killed mid-run (a crash, a power cut) left its check run's folder and worktrees behind: gone now.
  const pruned = await cleanLeftovers(s.dataDir, await checkouts(s.scanRoots, s.home), s.home, deps.exec)
  if (pruned) log(`removed what an interrupted check run left in ${count(pruned, 'checkout')}`)
  for (;;) {
    const at = deps.now().toISOString()
    const body = {
      version,
      platform: apiPlatform(deps.platform),
      profiles: await profiles(s.home),
      checkouts: await checkouts(s.scanRoots, s.home),
      // Check runs of this machine's owner come here instead of Vercel Sandbox while it is online.
      capabilities: ['check'],
    }
    try {
      const beat = await client.heartbeat(config.token, body)
      pollAfter = Math.max(minPollSeconds, beat.pollAfter)
      if (!online) {
        log(
          everOnline
            ? 'online again'
            : `online: ${count(body.profiles.length, 'Claude Code profile')}, ${count(body.checkouts.length, 'checkout')}, a heartbeat every ${pollAfter}s`,
        )
      }
      online = everOnline = true
      failures = 0
      lastError = undefined
      const next = JSON.stringify(beat.workers)
      if (next !== presets && (presets !== undefined || beat.workers.length > 0)) {
        log(
          `presets ${presets === undefined ? 'received' : 'updated'}: ${count(beat.workers.length, 'worker')}${beat.workers.length ? ` (${beat.workers.map(w => w.label).join(', ')})` : ''}`,
        )
      }
      presets = next
      await writeState(s.configDir, { at, ok: true, message: `online, ${count(beat.workers.length, 'worker preset')}` })
      await idle(pollAfter, body.checkouts)
    } catch (error) {
      if (error instanceof Disconnected) {
        log(`stopped: ${error.message}`)
        await writeState(s.configDir, { at, ok: false, message: error.message, disconnected: true })
        return 0
      }
      const message = error instanceof Error ? error.message : String(error)
      failures += 1
      online = false
      const delay = Math.min(pollAfter * 2 ** (failures - 1), maxBackoffSeconds)
      if (message !== lastError) log(`heartbeat failed: ${message}; retrying, next in ${delay}s and backing off`)
      lastError = message
      await writeState(s.configDir, { at, ok: false, message })
      await deps.sleep(delay * 1000)
    }
  }
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

async function showStatus(s: Settings, deps: Deps): Promise<number> {
  const config = await readConfig(s.configDir)
  if (!config) {
    deps.out(`Not connected (no ${tildify(configPath(s.configDir), s.home)}). Run \`just-standards-runner connect\`.`)
  } else {
    deps.out(`Connected as "${config.name}" to ${config.url} (owner ${config.owner}, machine ${config.machineId}).`)
    deps.out(`Config: ${tildify(configPath(s.configDir), s.home)} (the token is saved there, mode 600).`)
    const state = await readState(s.configDir)
    deps.out(
      state ? `Last heartbeat: ${state.at}, ${state.ok ? 'ok' : 'failed'}: ${state.message}` : 'Last heartbeat: none yet; run `just-standards-runner start`.',
    )
  }
  deps.out(`Service: ${await describeService(s, deps)}`)
  return config ? 0 : 1
}

/** `secrets`: what the service file also holds (PSI_KEY), only when installing it. */
function serviceFor(s: Settings, deps: Deps, secrets: Record<string, string> = {}): Service | undefined {
  return service({
    platform: deps.platform,
    home: s.home,
    uid: deps.uid,
    configDir: s.configDir,
    logFile: logPath(s.configDir),
    bunPath: deps.bunPath,
    cliPath: deps.cliPath,
    // A service starts with an empty PATH: the one it was installed from finds claude, git and gh for the fixes.
    environment: {
      RUNNER_CONFIG_DIR: s.configDir,
      RUNNER_SCAN_ROOTS: s.scanRoots.join(','),
      JUST_STANDARDS_URL: s.url,
      ...(deps.env.STANDARDS_BIN ? { STANDARDS_BIN: deps.env.STANDARDS_BIN } : {}),
      ...(deps.env.PATH ? { PATH: deps.env.PATH } : {}),
      ...secrets,
    },
  })
}

async function describeService(s: Settings, deps: Deps): Promise<string> {
  const svc = serviceFor(s, deps)
  if (!svc) return `not available on ${deps.platform}`
  const st = await serviceStatus(svc, deps.run)
  if (!st.installed) return 'not installed (optional: `just-standards-runner service install`)'
  return `${st.running ? 'running' : 'installed but not running'} (${svc.kind}, ${tildify(st.path, s.home)}; log in ${tildify(logPath(s.configDir), s.home)})`
}

/** What a Google API key, such as a PageSpeed Insights key, is made of. */
const PSI_KEY_FORM = /^[A-Za-z0-9_-]+$/

/** A script bunx unpacked into a temporary folder, which the OS may clean while the service still points at it. */
const isTemporary = (path: string) => path.includes('/bunx-') || path.startsWith(tmpdir())

async function serviceCommand(sub: 'install' | 'uninstall' | 'status', s: Settings, deps: Deps): Promise<number> {
  const svc = serviceFor(s, deps)
  if (!svc) {
    deps.err(unsupported(deps.platform))
    return 1
  }
  if (sub === 'status') {
    const st = await serviceStatus(svc, deps.run)
    deps.out(await describeService(s, deps))
    return st.running ? 0 : 1
  }
  if (sub === 'uninstall') {
    deps.out((await uninstall(svc, deps.run)) ? `Stopped and removed ${tildify(svc.path, s.home)}.` : "The service isn't installed; nothing to remove.")
    return 0
  }
  if (!(await readConfig(s.configDir))) {
    deps.err("This machine isn't connected; run `just-standards-runner connect` first.")
    return 1
  }
  if (isTemporary(deps.cliPath)) {
    deps.err(
      [
        `The runner is running from a temporary folder (${deps.cliPath}), which the OS may clean up; a service can't point there.`,
        'Install it first, then install the service:',
        '  bun add -g just-standards-runner',
        '  just-standards-runner service install',
      ].join('\n'),
    )
    return 1
  }
  // This machine's PageSpeed key: the shell's, else the one the installed service already had, so a reinstall keeps it.
  const psiKey = deps.env.PSI_KEY || (await installedEnvironment(svc)).PSI_KEY
  if (psiKey && !PSI_KEY_FORM.test(psiKey)) {
    deps.err(
      `PSI_KEY ${deps.env.PSI_KEY ? 'in this shell' : `in ${tildify(svc.path, s.home)}`} isn't a PageSpeed Insights key (letters, digits, - and _ only); nothing was installed.`,
    )
    return 1
  }
  await install(serviceFor(s, deps, psiKey ? { PSI_KEY: psiKey } : {})!, deps.run)
  if (psiKey)
    deps.out(
      `PSI_KEY is in its environment (${deps.env.PSI_KEY ? 'from this shell' : 'kept from the service installed before'}); only you can read ${tildify(svc.path, s.home)}.`,
    )
  deps.out(`Installed and started ${tildify(svc.path, s.home)}: the runner now starts at login and stays online in the background.`)
  deps.out(`Its log: ${tildify(logPath(s.configDir), s.home)}. To stop it: just-standards-runner service uninstall`)
  return 0
}

async function disconnect(s: Settings, deps: Deps): Promise<number> {
  const svc = serviceFor(s, deps)
  if (svc && (await uninstall(svc, deps.run))) deps.out(`Stopped and removed the background service (${tildify(svc.path, s.home)}).`)
  // The web app revokes the token too, so the machine leaves its list; offline, the token is still deleted here.
  const config = await readConfig(s.configDir).catch(() => undefined)
  let revoked = false
  if (config)
    revoked = await api(config.url, deps.fetch)
      .disconnect(config.token)
      .then(() => true)
      .catch(() => false)
  const had = await clearConfig(s.configDir)
  deps.out(
    !had
      ? "This machine wasn't connected; nothing to remove."
      : revoked
        ? "Disconnected: the web app revoked this machine's token, and it is deleted here."
        : "Disconnected here: this machine's token is deleted. The web app couldn't be reached, so remove the machine there too.",
  )
  return 0
}

if (import.meta.main) process.exit(await main(Bun.argv.slice(2)))
