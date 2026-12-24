import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { install, installedEnvironment, service, status, uninstall, type RunCommand, type ServiceOptions } from './index.ts'

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

async function options(platform: NodeJS.Platform): Promise<ServiceOptions> {
  const home = await mkdtemp(join(tmpdir(), 'runner-service-'))
  homes.push(home)
  const configDir = join(home, '.config', 'just-standards-runner')
  return {
    platform,
    home,
    uid: 501,
    configDir,
    logFile: join(configDir, 'runner.log'),
    command: ['/bin/sh', '/opt/start.sh', '/opt/bun/bin/bun', '/opt/runner/src/cli.ts'],
    environment: { RUNNER_CONFIG_DIR: configDir, RUNNER_SCAN_ROOTS: `${home}/Projects,/srv/a&b` },
  }
}

/** Records the commands; answers with the given exit code per program+subcommand, else 0. */
function fakeRun(codes: Record<string, number> = {}): RunCommand & { calls: string[] } {
  const calls: string[] = []
  const run: RunCommand = async argv => {
    calls.push(argv.join(' '))
    return { code: codes[argv.slice(0, 2).join(' ')] ?? 0, stdout: '', stderr: 'boom' }
  }
  return Object.assign(run, { calls })
}

describe('launchd', () => {
  test('the LaunchAgent plist: label, bun + cli + start, RunAtLoad, KeepAlive, the log, escaped values', async () => {
    const o = await options('darwin')
    const s = service(o)!
    expect(s.kind).toBe('launchd')
    expect(s.path).toBe(join(o.home, 'Library/LaunchAgents/dev.justanarthur.standards-runner.plist'))
    expect(s.contents).toContain('<key>Label</key>\n    <string>dev.justanarthur.standards-runner</string>')
    expect(s.contents).toContain(
      '<string>/bin/sh</string>\n      <string>/opt/start.sh</string>\n      <string>/opt/bun/bin/bun</string>\n      <string>/opt/runner/src/cli.ts</string>\n      <string>start</string>',
    )
    expect(s.contents).toContain('<key>RunAtLoad</key>\n    <true/>')
    expect(s.contents).toContain('<key>KeepAlive</key>')
    expect(s.contents).toContain(`<key>StandardOutPath</key>\n    <string>${o.logFile}</string>`)
    expect(s.contents).toContain(`<key>StandardErrorPath</key>\n    <string>${o.logFile}</string>`)
    expect(s.contents).toContain('/srv/a&amp;b')
    expect(s.contents).toContain(`<key>RUNNER_CONFIG_DIR</key>\n      <string>${o.configDir}</string>`)
  })

  test('install writes the plist and bootstraps it in gui/<uid>; uninstall boots it out and removes it', async () => {
    const o = await options('darwin')
    const s = service(o)!
    const run = fakeRun({ 'launchctl bootout': 3 }) // nothing loaded yet: ignored
    await install(s, run)
    expect(await readFile(s.path, 'utf8')).toBe(s.contents)
    expect(run.calls).toEqual([`launchctl bootout gui/501 ${s.path}`, `launchctl bootstrap gui/501 ${s.path}`])

    expect(await status(s, run)).toEqual({ installed: true, running: true, path: s.path })
    expect(run.calls.at(-1)).toBe('launchctl print gui/501/dev.justanarthur.standards-runner')

    const run2 = fakeRun()
    expect(await uninstall(s, run2)).toBe(true)
    expect(run2.calls).toEqual([`launchctl bootout gui/501 ${s.path}`])
    await expect(stat(s.path)).rejects.toThrow()
    expect(await uninstall(s, run2)).toBe(false)
    expect(await status(s, run2)).toEqual({ installed: false, running: false, path: s.path })
  })

  test('a failing bootstrap is an error with its output', async () => {
    const s = service(await options('darwin'))!
    await expect(install(s, fakeRun({ 'launchctl bootstrap': 5 }))).rejects.toThrow(/launchctl bootstrap gui\/501 .* failed \(5\): boom/)
  })
})

describe('systemd', () => {
  test('the user unit: ExecStart, Restart=on-failure, the log, quoted environment', async () => {
    const o = await options('linux')
    const s = service(o)!
    expect(s.kind).toBe('systemd')
    expect(s.path).toBe(join(o.home, '.config/systemd/user/just-standards-runner.service'))
    expect(s.contents).toContain('ExecStart="/bin/sh" "/opt/start.sh" "/opt/bun/bin/bun" "/opt/runner/src/cli.ts" "start"')
    expect(s.contents).toContain('Restart=on-failure')
    expect(s.contents).toContain(`StandardOutput=append:${o.logFile}`)
    expect(s.contents).toContain(`Environment="RUNNER_CONFIG_DIR=${o.configDir}"`)
    expect(s.contents).toContain('WantedBy=default.target')
  })

  test('install: daemon-reload, enable, restart (also over a running one); status: is-active; uninstall: disable --now, daemon-reload', async () => {
    const s = service(await options('linux'))!
    const run = fakeRun()
    await install(s, run)
    const steps = [
      'systemctl --user daemon-reload',
      'systemctl --user enable just-standards-runner.service',
      'systemctl --user restart just-standards-runner.service',
    ]
    expect(run.calls).toEqual(steps)
    // `enable --now` leaves a running service as it is: a reinstall has to restart it
    const again = fakeRun()
    await install(s, again)
    expect(again.calls).toEqual(steps)

    const inactive = fakeRun({ 'systemctl --user': 3 })
    expect(await status(s, inactive)).toMatchObject({ installed: true, running: false })
    expect(inactive.calls).toEqual(['systemctl --user is-active just-standards-runner.service'])

    const run2 = fakeRun()
    expect(await uninstall(s, run2)).toBe(true)
    expect(run2.calls).toEqual(['systemctl --user disable --now just-standards-runner.service', 'systemctl --user daemon-reload'])
  })
})

test('systemd: `$` and `%` in a path stay themselves: neither a variable nor a specifier', async () => {
  const o = await options('linux')
  const unit = service({ ...o, configDir: '/srv/$HOME 50%h', command: ['/bin/sh', '/opt/$USER/a%n.sh'] })!.contents
  expect(unit).toContain('ExecStart="/bin/sh" "/opt/$$USER/a%%n.sh" "start"')
  // a setting that expands specifiers but no variables
  expect(unit).toContain('WorkingDirectory=/srv/$HOME 50%%h\n')
})

test('systemd: a restart that fails is an error with its output', async () => {
  const s = service(await options('linux'))!
  const run: RunCommand = async argv => ({ code: argv[2] === 'restart' ? 1 : 0, stdout: '', stderr: 'boom' })
  await expect(install(s, run)).rejects.toThrow(/systemctl --user restart just-standards-runner.service` failed \(1\): boom/)
})

test('Windows has no service', async () => {
  expect(service(await options('win32'))).toBeUndefined()
})

describe('the file’s environment, read back', () => {
  for (const platform of ['darwin', 'linux'] as const)
    test(`${platform}: every value comes back as it was written, escaping undone`, async () => {
      const o = await options(platform)
      const odd = { STANDARDS_BIN: `/opt/a&b<c>"d'e%f\\g`, PSI_KEY: 'AIza_key-1' }
      const svc = service({ ...o, environment: { ...o.environment, ...odd } })!
      expect(await installedEnvironment(svc)).toEqual({})
      await install(svc, fakeRun())
      expect(await installedEnvironment(svc)).toEqual({ ...o.environment, ...odd })
    })

  for (const platform of ['darwin', 'linux'] as const)
    test(`${platform}: a value with a control character refuses the install and writes nothing; status still works`, async () => {
      const o = await options(platform)
      const svc = service({ ...o, environment: { ...o.environment, STANDARDS_BIN: '/opt/x\nExecStartPre=/bin/evil' } })!
      const run = fakeRun()
      await expect(install(svc, run)).rejects.toThrow('STANDARDS_BIN has a control character')
      expect(run.calls).toEqual([])
      await expect(stat(svc.path)).rejects.toThrow()
      expect((await status(svc, run)).installed).toBe(false)
    })
})

test('a reinstall replaces the file with a new 0600 one: never the old file’s wider rights, no temp file left', async () => {
  const o = await options('darwin')
  const svc = service(o)!
  await mkdir(join(o.home, 'Library', 'LaunchAgents'), { recursive: true })
  await writeFile(svc.path, 'old')
  await chmod(svc.path, 0o644)
  const before = (await stat(svc.path)).ino
  await install(svc, fakeRun())
  const after = await stat(svc.path)
  expect(after.ino).not.toBe(before)
  expect(after.mode & 0o777).toBe(0o600)
  expect(await readdir(join(o.home, 'Library', 'LaunchAgents'))).toEqual(['dev.justanarthur.standards-runner.plist'])
})
