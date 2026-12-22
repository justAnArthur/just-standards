import { existsSync } from 'node:fs'
import { readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { proxyNote, toolEnv } from '../env/index.ts'
import { githubPackages, isolated } from './isolated.ts'
import { isBerry, type Lockfile, LOCKFILES, scriptsOff, unfitYarn } from './managers.ts'

const INSTALL_MS = 10 * 60_000

/** The install command for a lockfile, and what its environment adds; a manager not on PATH runs through corepack or npx. */
export function installCommand(lock: Lockfile, yarnLock: string, which: (program: string) => string | null): { argv: string[]; env: Record<string, string> } {
  const program = LOCKFILES[lock]
  const launch = (name: string) => (which(name) ? [name] : which('corepack') ? ['corepack', name] : ['npx', '--yes', name])
  const launcher = program === 'bun' ? [process.execPath] : program === 'npm' ? ['npm'] : launch(program)
  const exact = program === 'npm' ? ['ci'] : ['install', program === 'yarn' && isBerry(yarnLock) ? '--immutable' : '--frozen-lockfile']
  const off = scriptsOff(program, yarnLock)
  return { argv: [...launcher, ...exact, ...off.args], env: off.env }
}

/** Runs a program with exactly `env`, to its end. A missing one is exit code 127. */
export type RunWith = (
  argv: string[],
  options: { cwd: string; env: Record<string, string>; onlyEnv: true; timeoutMs: number },
) => Promise<{ code: number; stdout: string; stderr: string }>

/**
 * Installs a checkout's dependencies as its lockfile pins them, from the nearest lockfile at or above the app's folder
 * (a monorepo installs at its root), its install scripts off. Private packages the lockfile names are read with `token`, GitHub
 * Packages', and with what this machine's own `.npmrc` holds, together, the token winning for the same host, through a registry
 * that keeps them to itself: the repo's settings and the package manager get no token (`isolated`). Nothing that holds a token
 * may run beside it.
 */
export async function installLocked(
  root: string,
  app: string,
  options: {
    token?: string | undefined
    exec: RunWith
    which: (program: string) => string | null
    home?: string
    environment?: Record<string, string | undefined>
  },
): Promise<{ ok: boolean; note: string }> {
  // a folder of the repo may be a link: an install would write where it leads
  const [real, top] = await Promise.all([realpath(app).catch(() => undefined), realpath(root)])
  if (!real || (real !== top && !real.startsWith(`${top}/`))) return { ok: false, note: 'its folder leads out of the repo: no dependencies installed' }
  let at = app
  let lock: Lockfile | undefined
  for (;;) {
    lock = (Object.keys(LOCKFILES) as Lockfile[]).find(name => existsSync(join(at, name)))
    if (lock || at === root || dirname(at) === at) break
    at = dirname(at)
  }
  if (!lock) return { ok: true, note: 'no lockfile: no dependencies installed' }
  const yarnLock = lock === 'yarn.lock' ? await readFile(join(at, lock), 'utf8') : ''
  const { argv, env } = installCommand(lock, yarnLock, options.which)
  const where = at === root ? 'the repo root' : at.slice(root.length + 1)
  const command = argv.map(arg => (arg === process.execPath ? 'bun' : arg)).join(' ')
  const { token, exec, home, environment } = options
  const { result: done, refused } = await isolated(
    at,
    LOCKFILES[lock],
    async own => {
      const run = (args: string[]) =>
        exec(args, { cwd: at, env: toolEnv({ COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...own, ...env }), onlyEnv: true, timeoutMs: INSTALL_MS })
      // only Yarn 3 and newer are known to keep the repo's own scripts off
      if (lock === 'yarn.lock' && isBerry(yarnLock)) {
        const asked = await run([...argv.slice(0, argv.indexOf('install')), '--version'])
        const why = unfitYarn(asked)
        if (why) return { ...asked, code: 1, stdout: '', stderr: why }
      }
      return run(argv)
    },
    {
      registries: token ? [githubPackages(token)] : [],
      // a manager that isn't installed is fetched by npx, through the same settings
      also: argv[0] === 'npx' ? [argv[2]!] : [],
      ...(home ? { home } : {}),
      ...(environment ? { environment } : {}),
    },
  )
  const proxy = proxyNote()
  if (done.code === 0) return { ok: true, note: `installed with \`${command}\` in ${where}${proxy ? `; ${proxy}` : ''}` }
  // A failed install leaves nothing behind, so the check that needs it says why itself.
  await rm(join(at, 'node_modules'), { recursive: true, force: true })
  const left = proxy ? `${proxy}; ` : ''
  const unread = refused.length ? `private packages couldn't be read: ${refused.join(', ')}; ` : ''
  return {
    ok: false,
    note: `\`${command}\` in ${where} failed or took over ${INSTALL_MS / 60_000} min: ${left}${unread}${`${done.stderr}\n${done.stdout}`.trim().slice(-1200)}`,
  }
}
