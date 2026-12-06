// The one reader of the environment: every variable just-standards and its packs read, with its default.
import { z } from 'zod'

const url = (fallback: string) => z.url().default(fallback)
const ms = (fallback: number) => z.coerce.number().int().nonnegative().default(fallback)

export const Env = z.object({
  /** Where the CLI finds its workspace; the current directory when unset. */
  STANDARDS_WORKSPACE: z.string().optional(),

  /** Where programs are looked up: checks that run a repo's tools (eslint, tsc) search it. */
  PATH: z.string().default(''),

  /** Programs, when they aren't on PATH under their usual name. */
  STANDARDS_GH_BIN: z.string().default('gh'),
  STANDARDS_CLAUDE_BIN: z.string().default('claude'),
  STANDARDS_CHROMIUM: z.string().optional(),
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

  /** Tuning. */
  STANDARDS_OBSERVATORY_GRADE: z.string().optional(),
  STANDARDS_OBSERVATORY_RETRY_MS: ms(5_000),
  STANDARDS_NU_GAP_MS: ms(1_000),
  STANDARDS_NU_RETRY_MS: ms(5_000),
  STANDARDS_PER_ORIGIN: z.coerce.number().int().positive().default(4),
  STANDARDS_PREVIEW_POLL_MS: ms(20_000),
})
export type Env = z.infer<typeof Env>

/**
 * The environment, parsed on every call rather than once: tests and long runs change these variables while the
 * process runs. A wrong value fails here with the variable's name.
 */
export const env = (): Env => Env.parse(process.env)
