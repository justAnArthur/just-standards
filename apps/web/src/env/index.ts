// The one reader of the web app's environment: every variable it reads, with its default.
import { z } from 'zod'

const secret = z.string().min(32, 'at least 32 characters')

export const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Set by Vercel: which kind of deployment this is. Unset locally. */
  VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
  /** Set to 1 once each preview gets its own Neon branch: until then previews share production's database. */
  PREVIEW_DB_BRANCHED: z.literal('1').optional(),
  /** The commit this deployment was built from: a sandbox run checks with the engine at it. */
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
  /** Set by Vercel: this deployment's host, its branch's host, and the production host. */
  VERCEL_URL: z.string().optional(),
  VERCEL_BRANCH_URL: z.string().optional(),
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),

  /**
   * Postgres (Neon through the Vercel Marketplace sets it, a branch per preview). `pglite://<dir>` keeps an
   * in-process Postgres in that folder, for local development without a server.
   */
  DATABASE_URL: z.string().default('pglite://.pglite'),
  /** Neon's direct (unpooled) connection, for migrations. */
  DATABASE_URL_UNPOOLED: z.string().optional(),

  /** Signs sessions and encrypts what Better Auth stores. */
  BETTER_AUTH_SECRET: secret.optional(),
  /** This app's own origin; derived from Vercel's variables when unset. */
  BETTER_AUTH_URL: z.url().optional(),

  /** The GitHub App's user OAuth: its Client ID and a client secret. Sign-in is off until both are set. */
  GITHUB_APP_CLIENT_ID: z.string().optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().optional(),
  /** The GitHub App itself (installations, webhooks; phase 2). Written by scripts/github-app.ts. */
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_SLUG: z.string().optional(),
  GITHUB_APP_WEBHOOK_SECRET: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  /** GitHub's API and site; a stub in end-to-end tests. */
  GITHUB_API_URL: z.url().default('https://api.github.com'),
  GITHUB_URL: z.url().default('https://github.com'),
  /** Shared by production and previews: production takes GitHub's callback and hands the profile to the preview. */
  OAUTH_PROXY_SECRET: secret.optional(),

  /** Who may sign in: comma-separated GitHub user ids (survive renames) or logins, `*` for anyone. justAnArthur's id. */
  ALLOWED_GITHUB_USERS: z.string().default('88618060'),

  /**
   * Where checks run: `sandbox` (Vercel Sandbox from SANDBOX_SNAPSHOT_ID) or `fake` (made-up results, for tests and
   * local development). Unset: sandbox when a snapshot is set, else fake off production.
   */
  CHECK_EXECUTOR: z.enum(['sandbox', 'fake']).optional(),
  /** The sandbox snapshot `node scripts/sandbox-snapshot.ts` printed, and the Chromium path inside it. */
  SANDBOX_SNAPSHOT_ID: z.string().optional(),
  SANDBOX_CHROMIUM: z.string().optional(),
  /**
   * The Vercel region sandboxes run in, and the snapshot is built in: a snapshot boots only in its own region, so change
   * both together (rebuild the snapshot with the same SANDBOX_REGION). iad1, the SDK's default, unless set.
   */
  SANDBOX_REGION: z
    .string()
    .regex(/^[a-z]{3}\d$/, 'a Vercel region id, such as iad1 or fra1')
    .default('iad1'),
  /**
   * What `claude -p`, the AI checks' judge, signs in with in the sandbox: a long-lived token from `claude setup-token`
   * (a Claude subscription), or an Anthropic API key. Without either, every AI check is an error that says so.
   */
  CLAUDE_CODE_OAUTH_TOKEN: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** A PageSpeed Insights API key for the speed checks (cwv, lighthouse): without it they share Google's keyless quota. */
  PSI_KEY: z.string().optional(),
  /**
   * A classic personal access token with read:packages, owned by the account whose private npm packages a repo
   * installs: GitHub Packages' npm registry refuses GitHub App installation tokens (403), even with Packages: read.
   * Where set, the sandbox install and deps-current read GitHub Packages with it instead of the App's packages token;
   * never handed to a run whose pack source isn't trusted.
   */
  GH_PACKAGES_TOKEN: z.string().optional(),
  /**
   * Encrypts what the database keeps of each website's bypass secret (asset settings → Firewall bypass): AES-256-GCM
   * under a key derived from it. At least 32 characters (`openssl rand -base64 32`); production and its previews need
   * the same value, since previews may read production's database. Saving a secret in production refuses without it.
   */
  ASSET_SECRETS_KEY: secret.optional(),
  /** How long the fake executor waits between results, in ms, so the grid visibly fills. */
  FAKE_EXECUTOR_DELAY_MS: z.coerce.number().int().nonnegative().default(40),

  /** Vercel Cron's bearer token for /api/cron/nightly (the nightly check); the route refuses every call while unset. */
  CRON_SECRET: z.string().min(16, 'at least 16 characters').optional(),

  /**
   * The free anonymous scan (src/scans). Keys the per-client limit: a client is counted by an HMAC of its address under
   * this secret, never by the address. At least 32 characters (`openssl rand -base64 32`); every scan is refused
   * while it is unset.
   */
  SCAN_LIMIT_SECRET: secret.optional(),
  /**
   * Off Vercel (self-hosted): the header the proxy in front of this deployment sets to the client's address, such as
   * `x-real-ip`. A header the client sends itself can't be trusted, so production off Vercel refuses every scan
   * without it. On Vercel, Vercel's own `x-real-ip` is used and this is ignored.
   */
  SCAN_CLIENT_IP_HEADER: z
    .string()
    .regex(/^[a-z0-9-]+$/i, 'a header name, such as x-real-ip')
    .refine(
      name => !/^(x-forwarded-for|forwarded)$/i.test(name),
      'a header only your proxy sets: a client can prepend its own values to x-forwarded-for and forwarded',
    )
    .optional(),
  /** Scans one client may start per window, and the window in minutes: 5 a day (UTC) by default. */
  SCAN_PER_CLIENT: z.coerce.number().int().positive().default(5),
  SCAN_CLIENT_WINDOW_MIN: z.coerce.number().int().positive().default(1440),
  /** Scans of one host (whoever asks) per window, and the window in minutes: no hammering one site. */
  SCAN_PER_HOST: z.coerce.number().int().positive().default(1),
  SCAN_HOST_WINDOW_MIN: z.coerce.number().int().positive().default(15),
  /**
   * Scans in all per day (UTC). A warning is logged when a day's scans cross 80% of it, and when the last is taken;
   * the same for one client's window and the AI budget (src/scans/README.md).
   */
  SCAN_DAILY_CAP: z.coerce.number().int().positive().default(1000),
  /**
   * The AI-judged items' budget for anonymous scans, USD a day (UTC), shared by every instance through the database;
   * unset, AI-judged items pause on every scan and the rest runs. Each scan reserves at most SCAN_AI_PER_SCAN_USD of it.
   */
  SCAN_AI_DAILY_USD: z.coerce.number().nonnegative().optional(),
  SCAN_AI_PER_SCAN_USD: z.coerce.number().positive().default(0.1),

  /**
   * The waitlist (src/waitlist): sign-ups one client may send per window, and the window in minutes. A client is
   * counted as for scans, by an HMAC of its address under SCAN_LIMIT_SECRET; without it every sign-up is refused.
   */
  WAITLIST_PER_CLIENT: z.coerce.number().int().positive().default(5),
  WAITLIST_CLIENT_WINDOW_MIN: z.coerce.number().int().positive().default(60),

  /** Turns on the test-only sign-in (Playwright). Ignored in production. */
  TEST_SIGN_IN_SECRET: secret.optional(),
})
export type Env = z.infer<typeof Env>

/** The environment, parsed on each call (tests change it); a wrong value fails here with the variable's name. */
export const env = (source: Record<string, string | undefined> = process.env): Env => Env.parse(source)

/** Production is Vercel's production deployment, or a production build run anywhere else. */
export const isProduction = (e: Env) => e.VERCEL_ENV === 'production' || (e.VERCEL_ENV === undefined && e.NODE_ENV === 'production')

/** This deployment's origin: the configured one, else the one Vercel gives this kind of deployment. */
export function appUrl(e: Env): string {
  if (e.BETTER_AUTH_URL) return e.BETTER_AUTH_URL
  const host = e.VERCEL_ENV === 'production' ? e.VERCEL_PROJECT_PRODUCTION_URL : (e.VERCEL_BRANCH_URL ?? e.VERCEL_URL)
  return host ? `https://${host}` : 'http://localhost:3000'
}

/** Where production lives, for the OAuth proxy; undefined off Vercel. */
export const productionUrl = (e: Env) => (e.VERCEL_PROJECT_PRODUCTION_URL ? `https://${e.VERCEL_PROJECT_PRODUCTION_URL}` : undefined)

/** Whether this build may change the database: never a preview that shares production's database. */
export const mayMigrate = (e: Env) => e.VERCEL_ENV !== 'preview' || e.PREVIEW_DB_BRANCHED === '1'

/** For tests: sets (or unsets, with undefined) process.env variables; returns the undo. */
export function withEnv(vars: Record<string, string | undefined>) {
  const before = Object.fromEntries(Object.keys(vars).map(name => [name, process.env[name]]))
  const apply = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else process.env[name] = value
    }
  }
  apply(vars)
  return () => apply(before)
}
