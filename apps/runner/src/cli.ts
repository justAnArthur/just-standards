#!/usr/bin/env -S bun --no-install --config=/dev/null --no-env-file --tsconfig-override=/dev/null
// The command is cli.sh beside this, which starts Bun away from the folder it is given in.
import 'just-standards/started-in'
// The runner's CLI: pairs this machine with the web app, keeps its heartbeat, and installs the opt-in service.
import { hostname as osHostname, tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { api, ApiError, Disconnected, type Fetch, type Platform } from './api/index.ts'
import { clearConfig, configPath, logPath, readConfig, readState, writeConfig, writeState } from './config/index.ts'
import { env, expandHome, settings, tildify, type Settings } from './env/index.ts'
import { ownBun, tokenVars, which, withoutTokens } from 'just-standards/env'
import { bunExec, cleanLeftovers, type Exec, runCheckJob } from './checks/index.ts'
import { cloneOf, copies, copiesOf, type Git, type Held, inUse, removeCopy, tidy, unpushed } from './git/index.ts'
import {
  commitOf,
  type Gate,
  gate,
  inDefaultBranch,
  type Known,
  known,
  readTrusted,
  type Trusted,
  trustPack,
  trustRepo,
  Unknown,
  untrust,
} from './trust/index.ts'
import { bunGit, bunSpawn, runJob, type Spawn } from './jobs/index.ts'
import { checkouts, printable, profiles } from './machine/index.ts'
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
  /** The runner's script, and the command a service runs it with. */
  cliPath: string
  command: (script: string) => string[]
  /** How fix and check runs start `standards`, git and package managers. */
  spawn: Spawn
  git: Git
  exec: Exec
  which: (program: string) => string | null
  /** Asks the person at the terminal, yes or no; no where nobody is there to ask. */
  confirm: (question: string) => Promise<boolean>
  /** The folder the command was given in. */
  cwd: () => string
  /** Starts this process over in its place with another environment, the same pid: it returns only where that isn't possible. */
  restart: (env: Record<string, string>) => void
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
  command: script => ownBun(script),
  cliPath: import.meta.path,
  spawn: bunSpawn,
  git: bunGit,
  exec: bunExec,
  which: program => which(program),
  confirm: async question => {
    if (process.stdin.isTTY) return /^y(es)?$/i.test((prompt(`${question} [y/N]`) ?? '').trim())
    console.error('This asks at a terminal, and there is none here.')
    return false
  },
  cwd: () => process.cwd(),
  restart: env => process.execve?.('/bin/sh', ownBun(import.meta.path, ...process.argv.slice(2)), env),
})

const help = `just-standards-runner ${version}: connects this machine to the just-standards web app.

Usage:
  just-standards-runner connect [--name <name>]   pair this machine with your account (opens a code to approve)
  just-standards-runner start                     keep this machine online and run the fixes started for it, in this terminal
  just-standards-runner status                    the connection, the last heartbeat and the service
  just-standards-runner service install           run \`start\` in the background at login (launchd or systemd)
  just-standards-runner service uninstall         stop and remove the background service
  just-standards-runner service status            whether the background service is installed and running
  just-standards-runner trust <owner/name>        let this repo's checks and fixes run on this computer, as you (none do until marked);
                                                  in a checkout, without a name: that repo
  just-standards-runner trust pack <owner/name>@<commit>
                                                  let the packs of this repo run here, at this commit
  just-standards-runner trust list                what is marked on this computer
  just-standards-runner untrust [pack] <owner/name>
                                                  take the mark off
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
    if (command === 'trust' && rest.length <= (sub === 'pack' ? 1 : 0)) return await mark(sub, rest[0], s, deps)
    if (command === 'untrust' && sub && rest.length === (sub === 'pack' ? 1 : 0)) return await unmark(sub, rest[0], s, deps)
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

/** This machine's own gh sign-in, to ask GitHub about private repos with; undefined without one. */
async function githubToken(deps: Deps): Promise<string | undefined> {
  const asked = await deps.exec(['gh', 'auth', 'token'])
  return asked.code === 0 ? asked.stdout.trim() || undefined : undefined
}

/** Marks a repo, or a pack source at a commit, as trusted on this computer, or lists the marks. Only a person here starts this. */
async function mark(sub: string | undefined, what: string | undefined, s: Settings, deps: Deps): Promise<number> {
  if (sub === 'list') {
    const { repos, packs } = await readTrusted(s.configDir)
    if (!repos.length && !packs.length)
      deps.out('Nothing is marked: no repo’s code runs on this computer. Mark one with `just-standards-runner trust <owner/name>`.')
    for (const { repo, id, at } of repos) deps.out(`${repo}  (GitHub repo ${id}, marked ${at.slice(0, 10)})`)
    for (const { repo, id, commit, at } of packs) deps.out(`packs of ${repo} at ${commit.slice(0, 12)}  (GitHub repo ${id}, marked ${at.slice(0, 10)})`)
    return 0
  }
  const asking = { fetch: deps.fetch, tokens: [await githubToken(deps)] }
  try {
    if (sub === 'pack') {
      const [, name, short] = what?.match(/^([^@]+)@([0-9a-f]{7,40})$/) ?? []
      if (!name || !short) return (deps.err('usage: just-standards-runner trust pack <owner/name>@<commit>'), 2)
      const repo = await known(name, asking)
      const commit = await commitOf(repo, short, asking)
      if (!(await inDefaultBranch(repo, commit.sha, asking))) {
        deps.err(
          `${commit.sha.slice(0, 12)} isn't in the ${repo.defaultBranch} branch of ${repo.repo}: it may come from anybody's pull request, so it wasn't marked.`,
        )
        return 1
      }
      deps.out(`The packs of ${repo.repo} at ${commit.sha}: "${commit.title}", by ${commit.author}${commit.date ? `, ${commit.date}` : ''}.`)
      deps.out(`Read what it changes first: https://github.com/${repo.repo}/commit/${commit.sha}`)
      deps.out('Their checks would run on this computer as you, with your sign-ins and the runs’ GitHub tokens within reach.')
      if (!(await deps.confirm('Mark them as trusted at this commit?'))) return (deps.err('Nothing was marked.'), 1)
      await trustPack(s.configDir, repo, commit.sha, deps.now())
      deps.out('Marked. A newer commit is asked about again.')
      return 0
    }
    // the folder itself, never one of the checkouts in it
    const here = tildify(deps.cwd(), s.home)
    const name = sub ?? (await checkouts([deps.cwd()], s.home, line => deps.err(printable(line)))).find(({ path }) => path === here)?.repo
    if (!name) return (deps.err('This folder is no checkout of a GitHub repo: name one, `just-standards-runner trust <owner/name>`.'), 2)
    const repo = await known(name, asking)
    await trustRepo(s.configDir, repo, deps.now())
    deps.out(`Marked ${repo.repo} (GitHub repo ${repo.id}${repo.fork ? ', a fork' : ''}) as trusted on this computer.`)
    for (const line of meaning(repo)) deps.out(line)
    return 0
  } catch (error) {
    if (!(error instanceof Unknown)) throw error
    deps.err(`Nothing was marked: ${error.message}`)
    return 1
  }
}

/** What marking a repo lets happen, all of it: said each time one is marked. */
const meaning = (repo: Known) => [
  `This one mark covers its checks and its fixes. From now on, as you and with your files and your gh, npm and Claude Code sign-ins within reach:`,
  `- its linter, its scripts and its dependencies run here, as they are in its ${repo.defaultBranch} branch: whatever is merged there later, too;`,
  '- whoever controls the web app can make Claude run commands on this computer while it fixes this repo. This holds even if you never start a fix yourself: the app can start one;',
  '- a fix uses your GitHub access: it can push to any repo you can push to;',
  '- its code could mark other repos here as well;',
  `- a copy of it stays on disk, with the work of its fixes, until you take the mark off and say the copy may go.`,
  `A running runner picks this up at its next run. Take it off with \`just-standards-runner untrust ${repo.repo}\`.`,
]

async function unmark(sub: string, what: string | undefined, s: Settings, deps: Deps): Promise<number> {
  const name = what ?? sub
  const found = await untrust(s.configDir, what ? 'packs' : 'repos', name)
  if (!found) {
    deps.err(`${name} isn't marked. \`just-standards-runner trust list\` shows what is.`)
    // the copy of one whose mark was taken off before: it was kept, or a run was under way
    const marked = new Set((await readTrusted(s.configDir)).repos.map(({ id }) => id))
    const left = what ? [] : (await copiesOf(s.dataDir, name)).filter(({ id }) => !marked.has(id))
    for (const copy of left) await offerToDelete(copy, s, deps)
    return left.length ? 0 : 1
  }
  deps.out(what ? `The packs of ${found.repo} don't run on this computer any more.` : `${found.repo} doesn't run on this computer any more.`)
  if (!what) await offerToDelete(found, s, deps)
  return 0
}

/** The copy of a repo that runs here no more: deleted when the person says so, told first what only it holds. */
async function offerToDelete(repo: { id: number; repo: string }, s: Settings, deps: Deps) {
  const dir = cloneOf(s.dataDir, repo)
  if (!(await copies(s.dataDir)).includes(repo.id)) return
  const at = tildify(dir, s.home)
  const again = `\`just-standards-runner untrust ${repo.repo}\` asks about it again.`
  if (await inUse(s.dataDir)) return deps.out(`The runner's copy of it is in ${at}. A run is under way, so it stays. ${again}`)
  const size = await deps.exec(['du', '-sh', dir])
  deps.out(`The runner's copy of it is in ${at}${size.code === 0 ? ` (${size.stdout.trim().split(/\s/)[0]})` : ''}.`)
  const held = await unpushed(dir, repo, deps.git).catch((error: unknown): Held[] => [
    { what: `couldn't look into it: ${error instanceof Error ? error.message : String(error)}` },
  ])
  if (held.length) {
    deps.out('GitHub may not have all it holds. This would be gone for good:')
    // names of files, which anybody may have chosen
    for (const { what, path } of held) deps.out(`- ${printable(`${what}${path ? `, in ${tildify(path, s.home)}` : ''}`)}`)
  }
  if (!(await deps.confirm('Delete the copy?'))) return deps.out(`The copy was kept. ${again}`)
  await removeCopy(s.dataDir, repo)
  deps.out('The copy was deleted.')
}

/** The marks as the app is told of them: nothing where the file can't be read, as nothing is trusted then. */
const toldOf = ({ repos, packs }: Pick<Trusted, 'repos' | 'packs'>) => ({
  repos: repos.map(({ id, repo }) => ({ id, repo })),
  packs: packs.map(({ id, repo, commit }) => ({ id, repo, commit })),
})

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
  // The code of the repos it works on runs as you, and can read the environment this process was started with, even once
  // it is deleted from it: the runner starts over without your shell's tokens.
  const held = tokenVars(deps.env)
  if (held.length) {
    deps.err(`${held.join(', ')} in this shell isn't used: the code of your repos could read it. The runner uses your gh sign-in (\`gh auth login\`).`)
    deps.restart(withoutTokens(deps.env))
    deps.err(`It couldn't start over without it: start it from a shell where ${held.join(', ')} isn't set.`)
    return 1
  }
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
  /** Refusals in a row: an app that offers them again and again is asked less and less often, until the marks change. */
  let refusals = 0
  let refusedAt = 0
  let refusedWith = ''
  let pausedUntil = 0
  const marksNow = async () => JSON.stringify(await readTrusted(s.configDir).catch(() => undefined))
  const watched = (): Gate => {
    const g = gate(s.configDir, deps.fetch)
    return {
      ...g,
      admit: async wanted => {
        const answer = await g.admit(wanted)
        const now = deps.now().getTime()
        // GitHub not answering is no refusal of ours, and an old one says nothing of now
        if ('refusal' in answer && answer.refusal.reason === 'unverified') return answer
        refusals = 'refusal' in answer ? (now - refusedAt < FORGET_MS ? refusals : 0) + 1 : 0
        refusedAt = now
        refusedWith = await marksNow()
        // the first is no reason to wait; then 10 s, 20 s… up to 5 minutes
        if (refusals > 1) pausedUntil = now + Math.min(5000 * 2 ** (refusals - 1), 5 * 60_000)
        return answer
      },
    }
  }
  /** When the copies were last looked through for fixes that are over. */
  let tidiedAt = 0
  let untidied = ''
  const tidyUp = async () => {
    if (deps.now().getTime() - tidiedAt < TIDY_MS) return
    tidiedAt = deps.now().getTime()
    if (!(await copies(s.dataDir)).length) return
    try {
      const { removed, failed } = await tidy(s.dataDir, { fetch: deps.fetch, tokens: [await githubToken(deps)] }, deps.git)
      if (removed.length)
        log(`removed the work of ${count(removed.length, 'fix', 'fixes')} that are over: ${printable(removed.map(({ branch }) => branch).join(', '))}`)
      // said when it changes, not every hour
      if (failed.length && failed.join() !== untidied) log(`couldn't look through ${printable(failed.join('; '))}`)
      untidied = failed.join()
    } catch (error) {
      log(`couldn't look through the copies of your repos: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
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
      await tidyUp()
      if (deps.now().getTime() < pausedUntil && (await marksNow()) === refusedWith) {
        await deps.sleep(Math.min(claimSeconds * 1000, until - deps.now().getTime()))
        continue
      }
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
              gate: watched(),
              githubToken: () => githubToken(deps),
              profiles: async () => (await profiles(s.home)).map(({ configDir }) => configDir),
              environment: deps.env,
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
              spawn: deps.spawn,
              exec: deps.exec,
              which: deps.which,
              gate: watched(),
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
  /** Each checkout that is left out is said once, not at every heartbeat. */
  const said = new Set<string>()
  const skipped = (line: string) => {
    if (!said.has(line)) log(printable(line))
    said.add(line)
  }
  // A runner killed mid-run (a crash, a power cut) left its run's folder behind: gone now.
  const dirs = (await checkouts(s.scanRoots, s.home, skipped)).map(({ path }) => expandHome(path, s.home))
  const left = await cleanLeftovers(s.dataDir, dirs, deps.exec)
  if (left.runs) log(`removed what ${count(left.runs, 'interrupted run')} left behind`)
  if (left.checkouts) log(`removed an older runner's worktree entries in ${count(left.checkouts, 'checkout')}`)
  for (;;) {
    const at = deps.now().toISOString()
    const body = {
      version,
      platform: apiPlatform(deps.platform),
      profiles: await profiles(s.home),
      checkouts: await checkouts(s.scanRoots, s.home, skipped),
      // Check runs of this machine's owner come here instead of Vercel Sandbox while it is online.
      capabilities: ['check', 'trust'],
      trusted: toldOf(await readTrusted(s.configDir).catch(() => ({ repos: [], packs: [] }))),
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

/** How often the runner looks for fixes whose pull request is over. */
const TIDY_MS = 60 * 60_000
/** How long a refusal counts for the pause after the next one. */
const FORGET_MS = 60 * 60_000

const count = (n: number, noun: string, many = `${noun}s`) => `${n} ${n === 1 ? noun : many}`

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

/**
 * Settings of the shell a service is installed from that it keeps: which standards to run and how its checks start
 * Chromium. A service starts with none of that shell's variables.
 */
const SERVICE_SETTINGS = ['STANDARDS_BIN', 'STANDARDS_CHROMIUM', 'STANDARDS_CHROMIUM_NO_SANDBOX', 'CHROME_DEVEL_SANDBOX', 'PLAYWRIGHT_BROWSERS_PATH'] as const

/** `secrets`: what the service file also holds (PSI_KEY), only when installing it. */
function serviceFor(s: Settings, deps: Deps, secrets: Record<string, string> = {}): Service | undefined {
  return service({
    platform: deps.platform,
    home: s.home,
    uid: deps.uid,
    configDir: s.configDir,
    logFile: logPath(s.configDir),
    command: deps.command(deps.cliPath),
    // A service starts with an empty PATH: the one it was installed from finds claude, git and gh for the fixes.
    environment: {
      RUNNER_CONFIG_DIR: s.configDir,
      RUNNER_SCAN_ROOTS: s.scanRoots.join(','),
      JUST_STANDARDS_URL: s.url,
      ...Object.fromEntries(SERVICE_SETTINGS.flatMap(name => (deps.env[name] ? [[name, deps.env[name]]] : []))),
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
