// The opt-in background service: a launchd LaunchAgent on macOS, a systemd user unit on Linux. Commands go through an
// injectable runner so tests check them without touching the real launchd or systemd.
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const label = 'dev.justanarthur.standards-runner'
export const unitName = 'just-standards-runner.service'

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}
export type RunCommand = (argv: string[]) => Promise<CommandResult>

export interface ServiceOptions {
  platform: NodeJS.Platform
  home: string
  /** The user id launchd's `gui/<uid>` domain needs. */
  uid: number
  configDir: string
  logFile: string
  /** The runner's command, which the service gives `start`. */
  command: string[]
  /** Variables the service is started with, so it finds the same config and checkouts as this shell. */
  environment: Record<string, string>
}

export interface Service {
  kind: 'launchd' | 'systemd'
  /** The file install writes. */
  path: string
  contents: string
  install: string[][]
  uninstall: string[][]
  status: string[]
}

/** The service for this platform; undefined where there is none (Windows). */
export function service(o: ServiceOptions): Service | undefined {
  if (o.platform === 'darwin') {
    const path = join(o.home, 'Library', 'LaunchAgents', `${label}.plist`)
    const domain = `gui/${o.uid}`
    return {
      kind: 'launchd',
      path,
      // Built when read, by install alone: a value it can't hold refuses the install, not status or uninstall.
      get contents() {
        return plist(o)
      },
      // bootout first so a re-install replaces a loaded agent; its failure (nothing loaded) is ignored.
      install: [
        ['launchctl', 'bootout', domain, path],
        ['launchctl', 'bootstrap', domain, path],
      ],
      uninstall: [['launchctl', 'bootout', domain, path]],
      status: ['launchctl', 'print', `${domain}/${label}`],
    }
  }
  if (o.platform === 'linux') {
    return {
      kind: 'systemd',
      path: join(o.home, '.config', 'systemd', 'user', unitName),
      get contents() {
        return unit(o)
      },
      install: [
        ['systemctl', '--user', 'daemon-reload'],
        ['systemctl', '--user', 'enable', unitName],
        // `enable --now` would leave a running service as it is, on the old unit and the old code
        ['systemctl', '--user', 'restart', unitName],
      ],
      uninstall: [['systemctl', '--user', 'disable', '--now', unitName]],
      status: ['systemctl', '--user', 'is-active', unitName],
    }
  }
  return undefined
}

export const unsupported = (platform: string) =>
  `a background service isn't supported on ${platform}; keep \`just-standards-runner start\` running in a terminal instead`

/**
 * Writes the service file and starts it; throws with the command's output when the last command fails. The file may
 * hold a secret (PSI_KEY), so it is readable by this user alone: written to a new 0600 file beside it, then renamed
 * over the old one, so its contents are never readable with an older file's wider rights.
 */
export async function install(s: Service, run: RunCommand): Promise<void> {
  await mkdir(dirname(s.path), { recursive: true })
  const temporary = `${s.path}.${process.pid}.tmp`
  try {
    await writeFile(temporary, s.contents, { mode: 0o600, flag: 'wx' })
    await rename(temporary, s.path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  for (const [i, argv] of s.install.entries()) {
    const result = await run(argv)
    const optional = s.kind === 'launchd' && i === 0
    if (result.code !== 0 && !optional) throw new Error(`\`${argv.join(' ')}\` failed (${result.code}): ${(result.stderr || result.stdout).trim()}`)
  }
}

/** Stops the service and removes its file; false when it wasn't installed. */
export async function uninstall(s: Service, run: RunCommand): Promise<boolean> {
  if (!(await exists(s.path))) return false
  for (const argv of s.uninstall) await run(argv) // already stopped is fine
  await rm(s.path, { force: true })
  if (s.kind === 'systemd') await run(['systemctl', '--user', 'daemon-reload'])
  return true
}

export interface ServiceStatus {
  installed: boolean
  running: boolean
  path: string
}

export async function status(s: Service, run: RunCommand): Promise<ServiceStatus> {
  const installed = await exists(s.path)
  const running = installed && (await run(s.status)).code === 0
  return { installed, running, path: s.path }
}

/** Runs a program, capturing its output; a missing program is exit code 127. */
export const runCommand: RunCommand = async argv => {
  try {
    const child = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, stdout, stderr }
  } catch (error) {
    return { code: 127, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The variables an installed service file starts the runner with, read back from it (unescaped as it was written);
 * empty when there is no file.
 */
export async function installedEnvironment(s: Service): Promise<Record<string, string>> {
  const contents = await readFile(s.path, 'utf8').catch(() => '')
  return s.kind === 'launchd' ? plistEnvironment(contents) : unitEnvironment(contents)
}

function plistEnvironment(contents: string): Record<string, string> {
  const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(contents)?.[1] ?? ''
  const env: Record<string, string> = {}
  for (const [, key, value] of dict.matchAll(/<key>([\s\S]*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g)) env[unxml(key!)] = unxml(value!)
  return env
}

function unitEnvironment(contents: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [, quoted] of contents.matchAll(/^Environment="((?:[^"\\]|\\.)*)"$/gm)) {
    const pair = unquote(quoted!)
    const at = pair.indexOf('=')
    if (at > 0) env[pair.slice(0, at)] = pair.slice(at + 1)
  }
  return env
}

function plist(o: ServiceOptions): string {
  const string = (value: string) => `<string>${xml(plain(value))}</string>`
  const env = Object.entries(o.environment)
    .map(([key, value]) => `      <key>${xml(plain(key, 'a variable name'))}</key>\n      ${string(plain(value, key))}`)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    ${string(label)}
    <key>ProgramArguments</key>
    <array>
      ${[...o.command, 'start'].map(string).join('\n      ')}
    </array>
    <key>EnvironmentVariables</key>
    <dict>
${env}
    </dict>
    <key>WorkingDirectory</key>
    ${string(o.configDir)}
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <dict>
      <!-- restarted after a crash, not after it stops because the machine was disconnected (exit 0) -->
      <key>SuccessfulExit</key>
      <false/>
    </dict>
    <key>ThrottleInterval</key>
    <integer>30</integer>
    <key>StandardOutPath</key>
    ${string(o.logFile)}
    <key>StandardErrorPath</key>
    ${string(o.logFile)}
  </dict>
</plist>
`
}

function unit(o: ServiceOptions): string {
  const env = Object.entries(o.environment)
    .map(([key, value]) => `Environment=${quote(`${plain(key, 'a variable name')}=${plain(value, key)}`)}`)
    .join('\n')
  return `[Unit]
Description=just-standards runner: keeps this machine connected to the just-standards web app
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${[...o.command, 'start'].map(argument).join(' ')}
${env}
WorkingDirectory=${percent(plain(o.configDir))}
Restart=on-failure
RestartSec=30
StandardOutput=append:${percent(o.logFile)}
StandardError=append:${percent(o.logFile)}

[Install]
WantedBy=default.target
`
}

/** systemd expands `%` specifiers in these settings: a literal one is doubled. */
const percent = (value: string) => value.replace(/%/g, '%%')

/**
 * A value as a service file may hold it: no control characters, which would end a systemd setting and start another
 * (a newline in a variable injecting lines into the unit), and which a plist can't hold.
 */
function plain(value: string, what = 'a value'): string {
  if ([...value].some(c => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))
    throw new Error(`${what} has a control character (a newline, a tab), which a service file can't hold; nothing was installed`)
  return value
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** `xml` undone, with the other entities a hand-edited plist may use. */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unxml = (value: string) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) =>
    name[0] === '#'
      ? String.fromCodePoint(name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10))
      : (ENTITIES[name.toLowerCase()] ?? whole),
  )
// systemd expands `%` specifiers even inside quotes.
const quote = (value: string) => `"${plain(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`
/** A word of ExecStart, where systemd also expands `$` variables: a literal one is doubled. */
const argument = (value: string) => quote(value).replace(/\$/g, '$$$$')
/** `quote`'s inside undone. */
const unquote = (value: string) => value.replace(/\\(.)|%%/g, (whole, escaped: string | undefined) => escaped ?? '%')

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )
