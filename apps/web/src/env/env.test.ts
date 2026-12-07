import { expect, test } from 'bun:test'
import { appUrl, env, isProduction, productionUrl } from './index.ts'

test('the origin: configured, else Vercel production host, else the branch host, else localhost', () => {
  expect(appUrl(env({ BETTER_AUTH_URL: 'https://standards.example.com' }))).toBe('https://standards.example.com')
  expect(appUrl(env({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'prod.app', VERCEL_URL: 'x.app' }))).toBe('https://prod.app')
  expect(appUrl(env({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'branch.app', VERCEL_URL: 'x.app' }))).toBe('https://branch.app')
  expect(appUrl(env({}))).toBe('http://localhost:3000')
  expect(productionUrl(env({}))).toBeUndefined()
})

test('production: Vercel production, or a production build off Vercel; never a preview', () => {
  expect(isProduction(env({ VERCEL_ENV: 'production' }))).toBe(true)
  expect(isProduction(env({ NODE_ENV: 'production' }))).toBe(true)
  expect(isProduction(env({ NODE_ENV: 'production', VERCEL_ENV: 'preview' }))).toBe(false)
  expect(isProduction(env({}))).toBe(false)
})

test('a short secret fails with its name', () => {
  expect(() => env({ BETTER_AUTH_SECRET: 'short' })).toThrow('BETTER_AUTH_SECRET')
  expect(() => env({ CRON_SECRET: 'short' })).toThrow('CRON_SECRET')
  expect(env({}).CRON_SECRET).toBeUndefined()
})
