import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (config: string, files: Record<string, string> = {}) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0' } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), 'src/payload.config.ts': config, ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const config = (secret: string, before = '') =>
  `import { buildConfig } from 'payload'\n${before}\nexport default buildConfig({\n  collections: [],\n  ${secret},\n  db: postgresAdapter({ pool: { connectionString: process.env.DATABASE_URI || '' } }),\n})\n`

test('the secret from the environment passes, also with an empty fallback (Payload refuses to start without one)', async () => {
  for (const secret of [
    'secret: process.env.PAYLOAD_SECRET',
    "secret: process.env.PAYLOAD_SECRET || ''",
    'secret: process.env.PAYLOAD_SECRET!',
    'secret: env.PAYLOAD_SECRET',
    "secret: process.env['PAYLOAD_SECRET']",
    "secret: getEnv('PAYLOAD_SECRET')",
  ])
    expect(await run(config(secret))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('reads the secret from the environment') })
  const named = await run(config('secret', 'const secret = process.env.PAYLOAD_SECRET as string'))
  expect(named).toMatchObject({ state: 'pass', evidence: expect.stringContaining('(process.env.PAYLOAD_SECRET as string)') })
})

test('junk: a literal fallback, a literal secret, or a NEXT_PUBLIC_ variable fails', async () => {
  expect(await run(config("secret: process.env.PAYLOAD_SECRET || 'dev-secret-change-me'"))).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('falls back to a literal'),
  })
  expect(await run(config("secret: process.env.PAYLOAD_SECRET ?? 'x'"))).toMatchObject({ state: 'fail' })
  expect(await run(config("secret: '9f2c1a7e4b0d'"))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is written into the code') })
  expect(await run(config('secret: process.env.NEXT_PUBLIC_PAYLOAD_SECRET'))).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('NEXT_PUBLIC_'),
  })
  expect(await run(config('secret: SECRET', "const SECRET = process.env.PAYLOAD_SECRET || 'secret'"))).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('falls back to a literal'),
  })
})

test('junk: every name the value reads is followed, not only a leading one', async () => {
  const fallback = await run(config('secret: process.env.PAYLOAD_SECRET || FALLBACK_SECRET', "const FALLBACK_SECRET = 'abc'"))
  expect(fallback).toMatchObject({ state: 'fail', evidence: expect.stringContaining("process.env.PAYLOAD_SECRET || ('abc')") })
  const chained = await run(config('secret: SECRET', "const DEV = 'dev-secret'\nconst SECRET = process.env.PAYLOAD_SECRET ?? DEV"))
  expect(chained).toMatchObject({ state: 'fail', evidence: expect.stringContaining('falls back to a literal') })
  const imported = await run(config('secret: process.env.PAYLOAD_SECRET || FALLBACK', "import { FALLBACK } from './fallback'"))
  expect(imported).toMatchObject({ state: 'manual', evidence: expect.stringContaining('reads FALLBACK') })
  const empty = await run(config('secret: process.env.PAYLOAD_SECRET || EMPTY', "const EMPTY = ''"))
  expect(empty).toMatchObject({ state: 'pass' })
})

test('no secret in buildConfig fails', async () => {
  expect(await run(config('serverURL: process.env.SERVER_URL'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('sets no secret') })
})

test('a secret defined in another file is manual: a person checks it, never a pass', async () => {
  const outcome = await run(config('secret: settings.secret', "import { settings } from './settings'"))
  expect(outcome).toMatchObject({ state: 'manual', evidence: expect.stringContaining('a person checks it') })
})

test('an app without a buildConfig call is na', async () => {
  expect(await run('export const x = 1\n')).toMatchObject({ state: 'na' })
})
