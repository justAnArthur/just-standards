// The one reader of the runner's environment: every variable it reads, with its default.
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { ownBun } from 'just-standards/env'
import { z } from 'zod'

export const Env = z.object({
  /** The web app this machine connects to. */
  JUST_STANDARDS_URL: z
    .url()
    .default('https://just-standards.vercel.app')
    // The token travels with every request: https, except to this machine itself.
    .refine(
      url => /^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(url),
      'JUST_STANDARDS_URL must be https (http only for localhost)',
    ),
  /** Where the runner keeps its config (the machine's token), its last heartbeat and its log. */
  RUNNER_CONFIG_DIR: z.string().min(1).default('~/.config/just-standards-runner'),
  /** Comma-separated folders searched for git checkouts, up to three levels deep. */
  RUNNER_SCAN_ROOTS: z.string().default('~/Projects'),
  /** Where fix runs keep their engine workspaces (one per business), with their run records and logs. */
  RUNNER_DATA_DIR: z.string().min(1).default('~/.local/share/just-standards-runner'),
  /** The just-standards CLI that runs checks and fixes: a path, or a name on PATH; the one installed with the runner when unset. */
  STANDARDS_BIN: z.string().min(1).optional(),
  /** This machine's PageSpeed Insights key for check runs here; the web app never sends its own. */
  PSI_KEY: z.string().min(1).optional(),
  /** The home folder `~` stands for; the OS's when unset. */
  HOME: z.string().min(1).optional(),
})
export type Env = z.infer<typeof Env>

/** The environment, parsed on each call (tests change it); a wrong value fails here with the variable's name. */
export const env = (source: Record<string, string | undefined> = process.env): Env => Env.parse(source)

/** What the rest of the runner uses: the environment with `~` expanded and the URL without a trailing slash. */
export interface Settings {
  url: string
  home: string
  configDir: string
  scanRoots: string[]
  dataDir: string
  /** How fix runs start the just-standards CLI: the program and its first arguments. */
  standards: string[]
  /** This machine's own PageSpeed key, for check runs. */
  psiKey?: string
}

/**
 * The just-standards CLI installed with the runner (its `just-standards` dependency), run by the Bun running the
 * runner. Without it nothing runs: a `standards` found on PATH may be anybody's, or of another release.
 */
export function bundledStandards(): string[] {
  try {
    return ownBun(Bun.resolveSync('just-standards/cli', import.meta.dir))
  } catch (error) {
    throw new Error(
      'the just-standards package isn’t installed beside the runner: install it again with `bun add -g just-standards-runner`, or set STANDARDS_BIN',
      {
        cause: error,
      },
    )
  }
}

export function settings(e: Env, bundled: () => string[] = bundledStandards): Settings {
  const home = e.HOME ?? homedir()
  return {
    url: e.JUST_STANDARDS_URL.replace(/\/+$/, ''),
    home,
    configDir: expandHome(e.RUNNER_CONFIG_DIR, home),
    dataDir: expandHome(e.RUNNER_DATA_DIR, home),
    standards: !e.STANDARDS_BIN ? bundled() : [e.STANDARDS_BIN.includes('/') ? expandHome(e.STANDARDS_BIN, home) : e.STANDARDS_BIN],
    ...(e.PSI_KEY ? { psiKey: e.PSI_KEY } : {}),
    scanRoots: e.RUNNER_SCAN_ROOTS.split(',')
      .map(root => root.trim())
      .filter(Boolean)
      .map(root => expandHome(root, home)),
  }
}

/** `~` and `~/x` to absolute paths under home; other paths resolved as given. */
export function expandHome(path: string, home: string): string {
  if (path === '~') return home
  if (path.startsWith('~/')) return join(home, path.slice(2))
  return resolve(path)
}

/** An absolute path under home written with `~`, as the runner reports paths to the web app. */
export function tildify(path: string, home: string): string {
  const rel = relative(home, path)
  if (rel === '') return '~'
  if (rel.startsWith('..') || isAbsolute(rel)) return path
  return `~/${rel}`
}
