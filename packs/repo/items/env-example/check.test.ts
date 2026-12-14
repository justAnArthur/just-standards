import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const code = {
  'src/db.ts': 'export const url = process.env.DATABASE_URL\nconst { SMTP_HOST, SMTP_PORT: port = 25 } = process.env\n',
  'src/client.tsx': "const key = import.meta.env.VITE_KEY ?? process.env['NEXT_PUBLIC_SITE']\nif (import.meta.env.DEV) {}\n",
  'src/platform.ts':
    'process.env.NODE_ENV; process.env.VERCEL_URL; process.env.NEXT_PUBLIC_VERCEL_ENV; process.env.CI; process.env.XDG_CACHE_HOME; process.env.LOCALAPPDATA\n',
  'scripts/migrate.ts': "process.env.PAYLOAD_MIGRATING = 'true'\nif (process.env.PAYLOAD_MIGRATING) {}\n",
  'src/db.test.ts': 'process.env.TEST_ONLY\n',
}

// Secret-shaped values, made at run time so the repo itself holds none (secret scanners read test files too).
const PASSWORD = Array.from({ length: 10 }, (_, i) => 'Hb4tN8wQ2zK6'[(i * 7) % 12]).join('')
const LIVE_KEY = ['sk', 'live', crypto.randomUUID().replaceAll('-', '').slice(0, 24)].join('_')

/** A URL with a password, built at run time so no line of this file is a credential a scanner flags. */
const dsnOf = (password: string, rest: string, user = 'app', scheme = 'postgres') => [scheme, '://', user, ':', password, '@', rest].join('')
/** Passwords a person chose: words and a short number, built at run time like the URLs. */
const CHOSEN = [
  ['Secret', '123'],
  ['pass', '123'],
  ['db_password', '456'],
  ['App-Secret', '321'],
  ['Access-Token', '890'],
].map(parts => parts.join('-'))

test('no example file fails and names what the code reads', async () => {
  const outcome = await run(code)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toStartWith('no .env.example; the code reads ')
  expect(outcome.evidence).toContain('DATABASE_URL (src/db.ts:1), SMTP_HOST (src/db.ts:2), SMTP_PORT (src/db.ts:2)')
})

test('names the variables the example misses, and skips platform, bundler, test and self-set ones', async () => {
  const outcome = await run({ ...code, '.env.example': 'DATABASE_URL=\n# SMTP_HOST=localhost\n' })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: '.env.example misses VITE_KEY (src/client.tsx:1), NEXT_PUBLIC_SITE (src/client.tsx:1), SMTP_PORT (src/db.ts:2)',
  })
})

test('passes when every variable is listed, commented or not, in any example file', async () => {
  const outcome = await run({
    ...code,
    '.env.example': 'DATABASE_URL=\n# SMTP_HOST=\nSMTP_PORT=25\n',
    'apps/web/.env.local.example': 'VITE_KEY=\nexport NEXT_PUBLIC_SITE=\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '.env.example, apps/web/.env.local.example lists all 5 variables the code reads' })
})

test('junk: the real .env copied to .env.example lists every name and fails for its values', async () => {
  const outcome = await run({
    ...code,
    '.env.example': `DATABASE_URL=postgres://admin:${PASSWORD}@db.acme-prod.net/acme\nSMTP_HOST=smtp.acme.sk\nSMTP_PORT=25\nVITE_KEY=${LIVE_KEY}\nNEXT_PUBLIC_SITE=https://acme.sk\n`,
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('DATABASE_URL (.env.example), VITE_KEY (.env.example)')
  expect(outcome.evidence).not.toContain(PASSWORD)
})

test('placeholders and local defaults are not secrets', async () => {
  const outcome = await run({
    ...code,
    '.env.example':
      'DATABASE_URL=postgres://postgres:postgres@localhost:5432/acme\nSMTP_HOST=localhost\nSMTP_PORT=25\nVITE_KEY=sk_test_your_key_here\nNEXT_PUBLIC_SITE=http://localhost:3000\n',
  })
  expect(outcome.state).toBe('pass')
})

// The fail-open this guards against: a word read anywhere in a value (`your`, `xxx`, `example`, `test`, `local`) made a
// real key that spelled one by chance a placeholder, so a copied .env passed.
test('junk: a real key that spells a placeholder word is still a secret', async () => {
  const run24 = (seed: string) => crypto.randomUUID().replaceAll('-', '').slice(0, 12) + seed + crypto.randomUUID().replaceAll('-', '').slice(0, 12)
  for (const word of ['your', 'xxx', 'example', 'change', 'replace', 'dummy', 'test', 'local', 'secret']) {
    const key = ['sk', 'live', run24(word)].join('_')
    const outcome = await run({ ...code, '.env.example': `DATABASE_URL=\nSMTP_HOST=\nSMTP_PORT=\nVITE_KEY=${key}\nNEXT_PUBLIC_SITE=\n` })
    expect([word, outcome.state]).toEqual([word, 'fail'])
    expect(outcome.evidence).toContain('VITE_KEY (.env.example)')
  }
})

test("placeholders in a URL's password, honest placeholders in words and a local stand-in are not secrets", async () => {
  const values = [
    'your-super-secret-jwt-token-with-at-least-32-characters-long',
    'your-32-character-secret-goes-here',
    'your-github-personal-access-token',
    'replace-with-a-long-random-string',
    'change-this-secret-in-production',
    'Dev-Secret-Change-In-Production',
    'supersecret-change-in-production-1',
    'LocalDevelopmentSecretKey',
    'Local_Test_Secret_Password_1',
    'ThisIsATestSecretForLocalDev1',
    'Your-32-Character-Secret-Here',
    'Replace_Me_With_32_Chars',
    'your_jwt_secret_at_least_32chars',
    '<from the dashboard>',
    '${API_SECRET:-}',
  ]
  const urls = [
    dsnOf(['your', 'password'].join('_'), 'db.acme.io:5432/acme'),
    dsnOf('password', 'db.example.com:5432/acme', 'user'),
    dsnOf(['npg', 'x'.repeat(12)].join('_'), 'ep-xxx-xxx-123456.us-east-2.aws.neon.tech/neondb', 'neondb_owner', 'postgresql'),
    dsnOf('postgres', 'supabase_db:5432/postgres', 'postgres'),
  ]
  const example = values.map((value, i) => `API_SECRET=${value}\nDATABASE_URL=${urls[i % urls.length]}`).join('\n')
  const outcome = await run({
    ...code,
    '.env.example': `${example}\nSMTP_HOST=\nSMTP_PORT=\nVITE_KEY=\nNEXT_PUBLIC_SITE=\n`,
    'src/api.ts': 'export const s = process.env.API_SECRET\n',
  })
  expect(outcome).toMatchObject({ state: 'pass' })
})

test('junk: a shell default, a short number by a word, or a strong password on a reserved host is read as the secret it is', async () => {
  const key = ['sk', 'live', crypto.randomUUID().replaceAll('-', '').slice(0, 24)].join('_')
  const strong = crypto.randomUUID().replaceAll('-', '').slice(0, 20)
  for (const [name, value] of [
    ['VITE_KEY', `\${VITE_KEY:-${key}}`],
    ['DATABASE_URL', dsnOf(`${PASSWORD}${PASSWORD}`, 'db.example.com:5432/acme')],
    ['DATABASE_URL', dsnOf(CHOSEN[0] as string, 'prod.acme.io/acme')],
    ['DATABASE_URL', dsnOf(strong, 'pg-prod-01:5432/acme')],
  ]) {
    const outcome = await run({ ...code, '.env.example': `SMTP_HOST=\nSMTP_PORT=\nVITE_KEY=\nNEXT_PUBLIC_SITE=\nDATABASE_URL=\n${name}=${value}\n` })
    expect([value, outcome.state]).toEqual([value, 'fail'])
    expect(outcome.evidence).toContain(`${name} (.env.example)`)
  }
})

test('code that reads no variables is na: there is nothing to list', async () => {
  expect((await run({ 'index.ts': 'console.log(1)\n' })).state).toBe('na')
})

test('precision corpus (2026-12-12): a commented-out placeholder and an all-zero emulator key are no leaked secrets', async () => {
  const outcome = await run({
    'src/env.ts': 'export const env = [process.env.PAYLOAD_SECRET, process.env.S3_ACCESS_KEY_ID, process.env.S3_SECRET_ACCESS_KEY]\n',
    '.env.example':
      '# PAYLOAD_SECRET=jawliejfiwoeijfaowiejfoaiwjefoiawjef\nPAYLOAD_SECRET=\nS3_ACCESS_KEY_ID=GK000000000000000000000000\nS3_SECRET_ACCESS_KEY=0000000000000000000000000000000000000000000000000000000000000000\n',
  })
  expect(outcome).toMatchObject({ state: 'pass' })
})

test('junk: a real-looking secret in a commented-out line is published all the same and fails', async () => {
  const outcome = await run({
    'src/pay.ts': 'export const key = process.env.PAYMENT_API_KEY\n',
    '.env.example': 'PAYMENT_API_KEY=\n# PAYMENT_API_KEY=pk9Xq2LmV7tR4sW8yB3nC6dF1gH5jK0z\n',
  })
  expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('PAYMENT_API_KEY (.env.example)') })
})

test('junk: an optional variable or one with a default is listed too, and the evidence names it beside a leaked value (precision corpus, jherr)', async () => {
  const outcome = await run({
    'payload.config.ts':
      "export default { secret: process.env.PAYLOAD_SECRET || '', plugins: process.env.BLOB_READ_WRITE_TOKEN ? [blob({ token: process.env.BLOB_READ_WRITE_TOKEN })] : [], url: process.env.SITE_URL ?? 'http://localhost:3000' }\n",
    '.env.example': `# PAYLOAD_SECRET=${PASSWORD}${PASSWORD}${PASSWORD}\n`,
  })
  expect(outcome.state).toBe('fail')
  for (const part of ['misses BLOB_READ_WRITE_TOKEN', 'SITE_URL', 'real secrets, not placeholders: PAYLOAD_SECRET']) expect(outcome.evidence).toContain(part)
})

test("code that reads variables only by a computed name couldn't be measured: an error, never n/a (review of PR 87)", async () => {
  const outcome = await run({
    'src/config.ts': "export const get = (key: string) => process.env[key]\nexport const all = ['A', 'B'].map(name => Bun.env[name.toUpperCase()])\n",
    'scripts/set.ts': "process.env[name] = 'x'\n",
  })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('src/config.ts:1')
  expect(outcome.evidence).toContain('src/config.ts:2')
  expect(outcome.evidence).not.toContain('scripts/set.ts')
  // a computed read beside named ones: the named ones are measured, the computed ones go to a person (review of PR 87)
  const code = { 'src/config.ts': 'export const url = process.env.DATABASE_URL\nexport const get = (key: string) => process.env[key]\n' }
  const named = await run({ ...code, '.env.example': 'DATABASE_URL=\n' })
  expect(named.state).toBe('manual')
  expect(named.evidence).toContain('lists the 1 variables the code reads by name')
  expect(named.evidence).toContain('src/config.ts:2')
  expect(named.evidence).not.toContain('lists all')
  // junk: a named variable missing still fails, computed reads or not
  expect((await run({ ...code, '.env.example': 'OTHER=\n' })).state).toBe('fail')
})
