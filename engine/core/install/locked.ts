import { readFile, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { toolEnv } from '../env/index.ts'
import { githubPackages, isolated } from './isolated.ts'

const INSTALL_MS = 10 * 60_000

/** A package manager by its lockfile: the install that takes exactly what it pins, its install scripts off. */
const LOCKFILES = ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json'] as const

const MANAGER = { 'bun.lock': 'bun', 'bun.lockb': 'bun', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'package-lock.json': 'npm' } as const

/** The install command for a lockfile, and what its environment adds; a manager not on PATH runs through corepack or npx. */
export function installCommand(
  lock: (typeof LOCKFILES)[number],
  yarnLock: string,
  which: (program: string) => string | null,
): { argv: string[]; env: Record<string, string> } {
  const launch = (program: string) => (which(program) ? [program] : which('corepack') ? ['corepack', program] : ['npx', '--yes', program])
  switch (lock) {
    case 'bun.lock':
    case 'bun.lockb':
      return { argv: [process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'pnpm-lock.yaml':
      return { argv: [...launch('pnpm'), 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'yarn.lock':
      // Yarn 2+ (its lockfile has __metadata) has no --ignore-scripts: scripts are off through its environment.
      return yarnLock.includes('__metadata:')
        ? { argv: [...launch('yarn'), 'install', '--immutable'], env: { YARN_ENABLE_SCRIPTS: 'false' } }
        : { argv: [...launch('yarn'), 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'package-lock.json':
      return { argv: ['npm', 'ci', '--ignore-scripts'], env: {} }
  }
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** Runs a program with exactly `env`, to its end. A missing one is exit code 127. */
export type RunWith = (
  argv: string[],
  options: { cwd: string; env: Record<string, string>; onlyEnv: true; timeoutMs: number },
) => Promise<{ code: number; stdout: string; stderr: string }>

/**
 * Installs a checkout's dependencies as its lockfile pins them, from the nearest lockfile at or above the app's folder
 * (a monorepo installs at its root), its install scripts off. Private packages are read with `token`, GitHub Packages', when
 * there is one, else with what this machine's own `.npmrc` holds, through a registry that keeps both to itself: the repo's
 * settings and the package manager get no token (`isolated`). Nothing that holds a token may run beside it.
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
  let lock: (typeof LOCKFILES)[number] | undefined
  for (;;) {
    for (const name of LOCKFILES) if (!lock && (await exists(join(at, name)))) lock = name
    if (lock || at === root || dirname(at) === at) break
    at = dirname(at)
  }
  if (!lock) return { ok: true, note: 'no lockfile: no dependencies installed' }
  const { argv, env } = installCommand(lock, lock === 'yarn.lock' ? await readFile(join(at, lock), 'utf8') : '', options.which)
  const where = at === root ? 'the repo root' : at.slice(root.length + 1)
  const command = argv.map(arg => (arg === process.execPath ? 'bun' : arg)).join(' ')
  const { token, exec, home, environment } = options
  const { result: done, refused } = await isolated(
    at,
    MANAGER[lock],
    own => exec(argv, { cwd: at, env: toolEnv({ COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...own, ...env }), onlyEnv: true, timeoutMs: INSTALL_MS }),
    { registries: token ? [githubPackages(token)] : [], ...(home ? { home } : {}), ...(environment ? { environment } : {}) },
  )
  if (done.code === 0) return { ok: true, note: `installed with \`${command}\` in ${where}` }
  // A failed install leaves nothing behind, so the check that needs it says why itself.
  await rm(join(at, 'node_modules'), { recursive: true, force: true })
  const unread = refused.length ? `private packages couldn't be read: ${refused.join(', ')}; ` : ''
  return {
    ok: false,
    note: `\`${command}\` in ${where} failed or took over ${INSTALL_MS / 60_000} min: ${unread}${`${done.stderr}\n${done.stdout}`.trim().slice(-1200)}`,
  }
}
