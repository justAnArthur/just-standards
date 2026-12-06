// End-to-end tests. Against a deployment: E2E_BASE_URL (a Vercel preview) and TEST_SIGN_IN_SECRET (the preview's).
// Locally, with neither set, they build nothing and run against `next start` on an in-memory database.
import { defineConfig } from '@playwright/test'
import { z } from 'zod'

const Env = z.object({
  E2E_BASE_URL: z.url().optional(),
  TEST_SIGN_IN_SECRET: z.string().default('local-e2e-secret-local-e2e-secret-0000'),
  VERCEL_AUTOMATION_BYPASS_SECRET: z.string().optional(),
  /** A browser already installed (`chrome`), instead of Playwright's own download. */
  E2E_CHANNEL: z.string().optional(),
})
const e = Env.parse(process.env)
const local = !e.E2E_BASE_URL
const port = 3107

export default defineConfig({
  testDir: 'e2e',
  use: {
    channel: e.E2E_CHANNEL,
    baseURL: e.E2E_BASE_URL ?? `http://localhost:${port}`,
    // Vercel's deployment protection lets Playwright through with the project's automation bypass secret.
    extraHTTPHeaders: e.VERCEL_AUTOMATION_BYPASS_SECRET ? { 'x-vercel-protection-bypass': e.VERCEL_AUTOMATION_BYPASS_SECRET } : {},
  },
  metadata: { testSignInSecret: e.TEST_SIGN_IN_SECRET },
  webServer: local
    ? {
        command: `bunx next start -p ${port}`,
        port,
        reuseExistingServer: false,
        // `next start` is a production build; posing as a Vercel preview is what lets the test sign-in exist.
        env: {
          VERCEL_ENV: 'preview',
          DATABASE_URL: 'pglite://memory',
          BETTER_AUTH_URL: `http://localhost:${port}`,
          BETTER_AUTH_SECRET: 'local-e2e-auth-secret-local-e2e-auth-secret',
          TEST_SIGN_IN_SECRET: e.TEST_SIGN_IN_SECRET,
        },
      }
    : undefined,
})
