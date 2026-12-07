// End-to-end tests. Against a deployment: E2E_BASE_URL (a Vercel preview) and TEST_SIGN_IN_SECRET (the preview's).
// Locally, with neither set, they build nothing and run against `next start` on an in-memory database.
import { generateKeyPairSync } from 'node:crypto'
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
const stub = 3108
/** A throwaway App key: the stub ignores the JWT, but the app signs one. */
const appKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

export default defineConfig({
  testDir: 'e2e',
  // One browser at a time locally: parallel headless Chrome can freeze a laptop. CI keeps Playwright's default.
  workers: process.env.CI ? undefined : 1,
  // Server actions against `next start` under several workers can take a few seconds.
  expect: { timeout: 10_000 },
  use: {
    channel: e.E2E_CHANNEL,
    baseURL: e.E2E_BASE_URL ?? `http://localhost:${port}`,
    // Vercel's deployment protection lets Playwright through with the project's automation bypass secret.
    extraHTTPHeaders: e.VERCEL_AUTOMATION_BYPASS_SECRET ? { 'x-vercel-protection-bypass': e.VERCEL_AUTOMATION_BYPASS_SECRET } : {},
  },
  metadata: { testSignInSecret: e.TEST_SIGN_IN_SECRET },
  webServer: local
    ? [
        { command: `bun e2e/github-stub.ts ${stub}`, port: stub, reuseExistingServer: false },
        {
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
            GITHUB_API_URL: `http://localhost:${stub}`,
            GITHUB_APP_ID: '1',
            GITHUB_APP_SLUG: 'just-standards-test',
            GITHUB_APP_PRIVATE_KEY: appKey,
            CHECK_EXECUTOR: 'fake',
            FAKE_EXECUTOR_DELAY_MS: '20',
          },
        },
      ]
    : undefined,
})
