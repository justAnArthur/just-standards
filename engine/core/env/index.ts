// The one reader of the environment: every variable just-standards and its packs read, with its default.
import { devNull } from 'node:os'
import { delimiter, isAbsolute } from 'node:path'
import { z } from 'zod'

const url = (fallback: string) => z.url().default(fallback)
const ms = (fallback: number) => z.coerce.number().int().nonnegative().default(fallback)

/**
 * PATH without its relative and empty entries, which name folders of whatever a program is started in: a checked repo's
 * `./node_modules/.bin/git`. With none left it names no folder, since an empty PATH is the current one to a shell.
 */
const SearchPath = z
  .string()
  .default('')
  .transform(path => path.split(delimiter).filter(isAbsolute).join(delimiter) || devNull)

export const Env = z.object({
  /** Where the CLI finds its workspace; the current directory when unset. */
  STANDARDS_WORKSPACE: z.string().optional(),

  /** Where programs are looked up, by the engine and by a checked repo's tools (eslint, tsc): absolute entries only. */
  PATH: SearchPath,

  /** Programs, when they aren't on PATH under their usual name. */
  STANDARDS_GH_BIN: z.string().default('gh'),
  STANDARDS_CLAUDE_BIN: z.string().default('claude'),
  STANDARDS_CHROMIUM: z.string().optional(),
  /**
   * `1` starts Chromium without its own sandbox. Only for a container that is itself the boundary (a VM or a sandbox of
   * its own) and where Chromium's sandbox can't start, for want of user namespaces. Never set by the engine itself.
   */
  STANDARDS_CHROMIUM_NO_SANDBOX: z.enum(['0', '1']).default('0'),
  STANDARDS_VNU_JAR: z.string().optional(),
  PLAYWRIGHT_BROWSERS_PATH: z.string().optional(),
  /** Where Playwright keeps its browsers by default, per platform. */
  LOCALAPPDATA: z.string().optional(),
  XDG_CACHE_HOME: z.string().optional(),

  /** Services checks call, overridable for tests or a mirror. */
  STANDARDS_NPM_REGISTRY: url('https://registry.npmjs.org'),
  STANDARDS_OSV_URL: url('https://api.osv.dev'),
  STANDARDS_OBSERVATORY_URL: url('https://observatory-api.mdn.mozilla.net'),
  STANDARDS_NU_URL: url('https://validator.w3.org/nu/'),
  STANDARDS_PSI_URL: url('https://www.googleapis.com/pagespeedonline/v5/runPagespeed'),
  STANDARDS_DOH_URL: url('https://cloudflare-dns.com/dns-query'),

  /**
   * For local tests only: hosts the private-address guard lets through, comma-separated (`localhost`), or `*` for every
   * host. Unset, the guard refuses every private, loopback, link-local, CGNAT and reserved address (R7).
   */
  STANDARDS_PRIVATE_HOSTS: z.string().optional(),

  /**
   * The anonymous scan's daily AI budget (USD) and the folder its spend is recorded in, a file a day: without both, the
   * scan's AI-judged items pause and the rest runs.
   */
  STANDARDS_AI_DAILY_USD: z.coerce.number().nonnegative().optional(),
  STANDARDS_AI_LEDGER: z.string().optional(),
  /**
   * A budget (USD) for this run alone, with no day: the share of the day's budget a web scan reserved for its engine,
   * used instead of the daily budget when set. `standards check` keeps to it too, one budget for the whole command; 0 (or
   * an empty value) asks no judge. Unset, `standards check` has no limit. No other command reads it.
   */
  STANDARDS_AI_RUN_USD: z.coerce.number().nonnegative().optional(),
  /**
   * What each AI judge call holds of the budget while it runs, so calls at once can't overshoot it; settled at its cost. It
   * is a Haiku call's: in `standards check` and a fix run, where each item keeps its model, Sonnet holds 5 times it, Opus 10, any other 20.
   */
  STANDARDS_AI_CALL_USD: z.coerce.number().positive().default(0.02),

  /**
   * The name every request of the checker sends: alone as a plain request's user agent, after a browser's or a crawler's
   * name. A host lets it through, or keeps it out, by this text (CHECKER.md). Whoever runs scans for others sets their own.
   */
  STANDARDS_CHECKER: z.string().min(1).default('just-standards (+https://github.com/justAnArthur/just-standards/blob/main/CHECKER.md)'),

  /** Tuning. */
  STANDARDS_OBSERVATORY_GRADE: z.string().optional(),
  STANDARDS_OBSERVATORY_RETRY_MS: ms(5_000),
  STANDARDS_NU_GAP_MS: ms(1_000),
  STANDARDS_NU_RETRY_MS: ms(5_000),
  /** Requests at once to one host that isn't a checked site (PageSpeed, npm, OSV). */
  STANDARDS_PER_ORIGIN: z.coerce.number().int().positive().default(4),
  /** Requests at once to a checked site, across every check of a run: more reads as an attack to its firewall. */
  STANDARDS_PER_SITE: z.coerce.number().int().positive().default(2),
  /** The gap between the starts of two requests to a checked site, jittered by half either way; 0 for none. */
  STANDARDS_SITE_GAP_MS: ms(100),
  /** How long to wait before asking a checked site again after its firewall turned the checker away (403 challenge, 429). */
  STANDARDS_RETRY_MS: ms(3_000),
  STANDARDS_PREVIEW_POLL_MS: ms(20_000),
  /** How long a fix waits for Claude Code to take up what sends its worker back. A turn of its own can come first. */
  STANDARDS_SENT_BACK_MS: ms(15 * 60_000),
  /** How long a fix that handed its change over waits for each answer: a preview of it and its checks, or a review. */
  STANDARDS_ANSWER_MS: ms(30 * 60_000),

  /** A GitHub token (gh reads it itself): checks also ask GitHub Packages with it, for a repo's private npm packages. */
  GH_TOKEN: z.string().optional(),
  GITHUB_TOKEN: z.string().optional(),
  /**
   * npm's own variable for a registry token: where it is set, checks ask GitHub Packages with it before GH_TOKEN. A
   * sandbox run never sets it for the checks: the packages token goes to the install alone, and the latest versions
   * of the repo's private packages are read before the checks, into STANDARDS_NPM_LATEST.
   */
  NODE_AUTH_TOKEN: z.string().optional(),
  /**
   * A JSON file of `{ "<registry> <package>": "<latest version>" }`, read before the registry is asked: written before
   * the checks by `engine/cli/npm-latest.ts`, the one step that holds the packages token.
   */
  STANDARDS_NPM_LATEST: z.string().optional(),

  /**
   * What `claude -p` (an AI check's judge) signs in with where no one logged in, a sandbox: a long-lived token from
   * `claude setup-token`, or an API key. Handed to the judge alone, never to a checked repo's tools.
   */
  CLAUDE_CODE_OAUTH_TOKEN: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),

  /** Set on CI: a test that needs a tool fails there when the tool is missing, instead of skipping. */
  CI: z.string().optional(),

  /**
   * What a checked repo's tools (its eslint config, tsc, an install) get besides PATH: a home, a temp folder, a locale
   * and where bun, pnpm, corepack and Java live. Never the host's tokens: `toolEnv` passes only these.
   */
  HOME: z.string().optional(),
  USERPROFILE: z.string().optional(),
  APPDATA: z.string().optional(),
  SystemRoot: z.string().optional(),
  TMPDIR: z.string().optional(),
  TEMP: z.string().optional(),
  TMP: z.string().optional(),
  USER: z.string().optional(),
  LOGNAME: z.string().optional(),
  LANG: z.string().optional(),
  LC_ALL: z.string().optional(),
  NODE_ENV: z.string().optional(),
  BUN_INSTALL: z.string().optional(),
  PNPM_HOME: z.string().optional(),
  COREPACK_HOME: z.string().optional(),
  /** `0` keeps corepack from downloading a package manager: a run that set it holds for what it starts. */
  COREPACK_ENABLE_NETWORK: z.string().optional(),
  JAVA_HOME: z.string().optional(),
})
export type Env = z.infer<typeof Env>

/**
 * The environment, parsed on every call rather than once: tests and long runs change these variables while the
 * process runs. A wrong value fails here with the variable's name.
 */
export const env = (): Env => Env.parse(process.env)

/** Where `program` is on the cleaned PATH (`env().PATH`, no relative or empty entry), as `Bun.which` finds it. */
export const which = (program: string, cwd?: string) => Bun.which(program, { PATH: env().PATH, ...(cwd ? { cwd } : {}) })

/** The variables a checked repo's tools inherit: PATH and the few in `Env` a tool needs to run, nothing else. */
export const TOOL_VARS = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'SystemRoot',
  'LOCALAPPDATA',
  'XDG_CACHE_HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'NODE_ENV',
  'BUN_INSTALL',
  'PNPM_HOME',
  'COREPACK_HOME',
  'COREPACK_ENABLE_NETWORK',
  'JAVA_HOME',
] as const

const PROXY_VARS = /^(https?_proxy|all_proxy|no_proxy)$/i

const proxies = () => Object.entries(process.env).flatMap(([name, value]) => (value && PROXY_VARS.test(name) ? [{ name, value }] : []))

/** An `@` in a proxy's address may carry a user, a password or a token, in whatever form. */
const signsIn = ({ name, value }: { name: string; value: string }) => /proxy$/i.test(name) && value.includes('@')

/**
 * The proxy variables, so an install behind a proxy reaches the registry through it. One with a sign-in is left out:
 * what gets these variables runs code anyone wrote.
 */
const proxyEnv = (): Record<string, string> => Object.fromEntries(proxies().flatMap(proxy => (signsIn(proxy) ? [] : [[proxy.name, proxy.value]])))

/** What an install's record says of the proxy variables `toolEnv` leaves out, by name; undefined where it leaves out none. */
export function proxyNote(): string | undefined {
  const names = proxies().flatMap(proxy => (signsIn(proxy) ? [proxy.name] : []))
  if (!names.length) return undefined
  return `${names.join(', ')} ${names.length > 1 ? 'were left out: they hold' : 'was left out: it holds'} a sign-in, which a repo's programs don't get`
}

/**
 * The environment for a program from a checked repo (its linter config is code, an install runs lifecycle scripts):
 * the allowlisted variables and `proxyEnv`, CI=1 so nothing prompts, then `extra`. The host's tokens never reach it.
 */
export function toolEnv(extra: Record<string, string> = {}): Record<string, string> {
  const all = env()
  const kept = Object.fromEntries(TOOL_VARS.flatMap(name => (all[name] ? [[name, all[name]]] : [])))
  return { ...kept, ...proxyEnv(), CI: '1', ...extra }
}

/**
 * Variables Chromium itself may need beside `toolEnv`'s: the time zone pages see, Fontconfig's files (Linux fonts),
 * the library path of a Chromium installed outside the system's, and the setuid helper its sandbox starts through where
 * there are no user namespaces.
 */
const BROWSER_VARS = /^(CHROME_DEVEL_SANDBOX|TZ|FONTCONFIG_FILE|FONTCONFIG_PATH|LD_LIBRARY_PATH)$/i

/**
 * The environment for Chromium, which loads pages anyone wrote: `toolEnv`'s and BROWSER_VARS, nothing else. Its proxy
 * variables are used for the sites when the guard's isn't.
 */
export function browserEnv(): Record<string, string> {
  const extra = Object.entries(process.env).flatMap(([name, value]) => (value && BROWSER_VARS.test(name) ? [[name, value]] : []))
  return toolEnv(Object.fromEntries(extra))
}

/** The variable a workspace secret named `name` is read from before `secrets.yml`: `check-bypass` → STANDARDS_SECRET_CHECK_BYPASS. */
export const secretVar = (name: string) => `STANDARDS_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`

/** A workspace secret handed in through the environment (a sandbox run's), if it is. */
export const secretFromEnv = (name: string): string | undefined => process.env[secretVar(name)] || undefined

/**
 * Variables only the engine's own code may read: a registry or API token, a site's bypass secret. Never passed to a
 * program it starts, not even a host tool like git or gh (see `hostEnv`).
 */
const ENGINE_ONLY = /^(NODE_AUTH_TOKEN|NPM_TOKEN|YARN_NPM_AUTH_TOKEN|BUN_AUTH_TOKEN|PSI_KEY|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|STANDARDS_SECRET_.+)$/

/**
 * The environment for a host tool the engine trusts (git, gh, the claude a check or a fix starts): the engine's own, without the
 * variables in ENGINE_ONLY. gh keeps GH_TOKEN. A program from a checked repo gets `toolEnv` instead.
 */
export function hostEnv(): Record<string, string> {
  return inherited(process.env, name => !ENGINE_ONLY.test(name))
}

/** The values no text may show that others read: the engine's own variables, and GitHub and packages tokens in whatever variable. */
export const heldSecrets = (): string[] => {
  const tokens = new Set(tokenVars())
  return Object.entries(process.env).flatMap(([name, value]) => (value && (ENGINE_ONLY.test(name) || tokens.has(name)) ? [value] : []))
}

/** Windows names it `Path` too. */
const PATH_NAME = process.platform === 'win32' ? /^path$/i : /^PATH$/

/** The variables of `environment` that `keeps` takes, for a program to inherit: PATH as `Env` reads it. */
function inherited(environment: Record<string, string | undefined>, keeps: (name: string) => boolean): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).flatMap(([name, value]) =>
      value === undefined || !keeps(name) ? [] : [[name, PATH_NAME.test(name) ? SearchPath.parse(value) : value]],
    ),
  )
}

export { BUN_ALONE, ownBun } from './bun.ts'

/** Every variable, for a file of the user's that names its own (`${NAME}` in an `.npmrc`). */
export const allVars = (): Record<string, string | undefined> => process.env

/** A GitHub or packages token, by its variable's name or by its issuer's format, in whatever variable it is. */
const TOKEN_NAME = /^(GH|GITHUB)_(ENTERPRISE_)?TOKEN$|^(NODE_AUTH|NPM|YARN_NPM_AUTH|BUN_AUTH)_TOKEN$|_authToken$/i
const TOKEN_VALUE = /\b(gh[pousr]_\w{20,}|github_pat_\w{20,}|npm_[A-Za-z0-9]{30,})/

/** The variables of `environment` that hold a GitHub or packages token, by name. */
export const tokenVars = (environment: Record<string, string | undefined> = process.env): string[] =>
  Object.entries(environment).flatMap(([name, value]) => (value && (TOKEN_NAME.test(name) || TOKEN_VALUE.test(value)) ? [name] : []))

/** `environment` without its GitHub and packages tokens. */
export function withoutTokens(environment: Record<string, string | undefined> = process.env): Record<string, string> {
  const held = new Set(tokenVars(environment))
  return inherited(environment, name => !held.has(name))
}

/** What git needs to reach a remote over ssh or https, through gh's credential helper or a proxy. */
const REMOTE_VARS =
  /^(SSH_AUTH_SOCK|GIT_SSH_COMMAND|GIT_SSL_CAINFO|GIT_CONFIG_GLOBAL|XDG_CONFIG_HOME|GH_CONFIG_DIR|GH_TOKEN|GITHUB_TOKEN|https?_proxy|all_proxy|no_proxy)$/i

/** The variables a `git fetch` gets beside `toolEnv`'s: only a command that runs nothing it fetched may have them. */
export const remoteEnv = (): Record<string, string> =>
  Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value !== undefined && REMOTE_VARS.test(name) ? [[name, value]] : [])))

/** For tests: sets `vars` in process.env; the returned function puts each one back as it was, unset ones removed. */
export function setEnv(vars: Record<string, string>) {
  const before = Object.fromEntries(Object.keys(vars).map(name => [name, process.env[name]]))
  Object.assign(process.env, vars)
  return () => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else Object.assign(process.env, { [name]: value })
    }
  }
}
