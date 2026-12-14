import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { generateKeyPairSync } from 'node:crypto'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import trackedSecrets, { entropy, envFile, fakePem, secretsIn } from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return trackedSecrets(contextOf({ path: dir }))
}
// Secrets made up at run time, so no test file holds one.
const random = (n: number, alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), byte => alphabet[byte % alphabet.length]).join('')
// a fixed value (each hex digit three times, 4 bits per character): a random one fell under 3.5 bits now and then
const hex = () => '71efaeb0f48ac8063cd85fd62131e7cab52d0b5762439994'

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

test('junk: a real-looking secret in .env.example (not a .env file) fails', async () => {
  const outcome = await check({
    '.env.example': `DATABASE_URL=postgres://user:pass@localhost:5432/app\nPAYLOAD_SECRET=${hex()}\nNEXT_PUBLIC_SITE_URL=https://example.com\n`,
  })
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('1 secrets in 1 tracked files') })
  expect(outcome.evidence).toContain('high-entropy-value in .env.example:2')
})

// What code-quality/no-env caught, now an alias of this item: any tracked env file a program loads, whatever it holds.
test('junk: a tracked env file a program loads fails, whatever its values, in any folder and under any env name', async () => {
  // values written at run time, so no line of this file is a credential a scanner flags
  const lines = [
    ['DB_PASSWORD', '123456'],
    ['PAYLOAD_SECRET', 'secret'],
    ['ADMIN_PASSWORD', 'password'],
    ['DATABASE_PASSWORD', 'postgres'],
    ['SMTP_PASS', 'abc'],
    ['RESEND_KEY', ['re', 'abc123short'].join('_')],
    ['DB_PASSWORD', '"correct horse"'],
  ]
  for (const [name, value] of lines) {
    const outcome = await check({ 'README.md': '# x', '.env.production': `NEXT_PUBLIC_SITE_URL=https://acme.example\n${name}=${value}\n` })
    expect([name, value, outcome.state]).toEqual([name, value, 'fail'])
    expect(outcome.evidence).toContain(`tracked-env-file in .env.production (sets ${name})`)
    expect(outcome.evidence).not.toContain(`=${value}`)
  }
  for (const path of [
    '.env',
    '.env.local',
    'apps/web/.env.production',
    '.env_staging',
    'packages/api/.env',
    'test/fixtures/.env',
    'fixtures/app/.env.test',
    'vendor/.env',
    'node_modules/x/.env',
  ]) {
    const outcome = await check({ 'README.md': '# x', [path]: 'KEY=1\n' })
    expect([path, outcome.state]).toEqual([path, 'fail'])
    expect(outcome.evidence).toContain(`tracked-env-file in ${path}`)
  }
})

test('junk: a tracked env file without a secret still fails, as no-env failed it: its values are the ones in use', async () => {
  const outcome = await check({ '.env': 'NEXT_PUBLIC_SITE_URL=https://acme.example\nPORT=3000\nDB_PASSWORD=\n' })
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('1 secrets in 1 tracked files') })
  expect(outcome.evidence).toEndWith(': tracked-env-file in .env')
})

test('example env files are read like any config file: names with empty or short values pass', async () => {
  const outcome = await check({
    '.env.example': 'DB_PASSWORD=hunter2\n',
    'apps/web/.env.local.example': 'API_TOKEN=abc123\n',
    '.env.sample': 'SECRET=short\n',
    '.env.template': 'SECRET=\n',
    '.env.dist': 'SECRET=\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('no secret in 5 tracked files') })
  expect(['.env', '.env.local', 'a/.env.production', '.env_staging', 'fixtures/.env.test', '.env.local.sample'].every(envFile)).toBe(true)
  expect(['.env.example', 'a/.env.local.example', '.env.sample', '.env.template', '.env.dist', '.envrc', 'env.txt'].some(envFile)).toBe(false)
})

// a placeholder in a Stripe key's shape, built here so the repo itself holds no key-shaped string
const PLACEHOLDER_STRIPE = ['sk', 'test', 'x'.repeat(24)].join('_')

test('junk: a provider key in config.json, and a token in source, fail, by rule and line only', async () => {
  const aws = `AKIA${random(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`
  const github = `ghp_${random(36)}`
  const outcome = await check({ 'config.json': `{\n  "region": "eu",\n  "key": "${aws}"\n}\n`, 'src/client.ts': `export const token = '${github}'\n` })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('aws-access-key in config.json:3')
  expect(outcome.evidence).toContain('github-token in src/client.ts:1')
  expect(outcome.evidence).not.toContain(aws)
  expect(outcome.evidence).not.toContain(github)
})

test('junk: a production database URL with its password fails; a local one does not', async () => {
  expect(secretsIn(`DATABASE_URL=postgres://app:${random(24)}@db.eu-west.example.net:5432/app`, true)).toEqual(['database-url-password'])
  expect(secretsIn('DATABASE_URL=postgres://postgres:postgres@localhost:5432/app', true)).toEqual([])
})

test('placeholders, empty values, public values and allowed lines pass', async () => {
  const outcome = await check({
    '.env.example': `PAYLOAD_SECRET=\nRESEND_API_KEY=re_your_key_here\nSTRIPE_SECRET_KEY=${PLACEHOLDER_STRIPE}\nAPI_TOKEN=<token>\n`,
    'src/a.ts': `export const fixture = '${hex()}' // gitleaks:allow\nexport const sha = '${hex()}'\n`,
    'package.json': JSON.stringify({ name: 'app', version: '1.0.0' }),
  })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toStartWith('no secret in 3 tracked files')
})

test('entropy', () => {
  expect(entropy('aaaaaaaaaaaaaaaaaaaa')).toBe(0)
  expect(entropy(hex())).toBeGreaterThan(3.5)
})

// A PEM header built here, so the repo itself holds none.
const pem = (body: string) => [`-----BEGIN ${'PRIVATE'} KEY-----`, body, `-----END ${'PRIVATE'} KEY-----`].join('\n')
/** Base64 in PEM's lines of 64. */
const lines64 = (base64: string) => base64.match(/.{1,64}/g)!.join('\n')
/**
 * A key's body, fixed: one DER SEQUENCE of 1190 bytes, as an RSA key in PKCS #8 is, filled from a seeded generator, with
 * `spell` written into its base64 at a group boundary. A key is key-shaped whatever its characters spell, so a fixed
 * body is as real to the check as a fresh one, and the test the same on every run.
 */
function keyBody(seed: number, spell = '') {
  const bytes = new Uint8Array(1194)
  bytes.set([0x30, 0x82, 0x04, 0xa6])
  let state = seed
  for (let i = 4; i < bytes.length; i++) {
    state = (state * 1103515245 + 12345) >>> 0
    bytes[i] = state >>> 24
  }
  // byte 600 starts base64 group 200: characters 800 on
  if (spell)
    bytes.set(
      Uint8Array.from(atob(spell), char => char.charCodeAt(0)),
      600,
    )
  return lines64(btoa(String.fromCharCode(...bytes)))
}
const KEY_BODY = () => keyBody(1)
/**
 * Real keys of every format OpenSSL writes as PEM, made once as the file loads (RSA's prime search takes a varying
 * time, kept out of any test's timeout): their bodies differ on each run, never their shape.
 */
const REAL_KEYS = (() => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  const ed = generateKeyPairSync('ed25519').privateKey
  return [
    rsa.export({ type: 'pkcs8', format: 'pem' }),
    rsa.export({ type: 'pkcs1', format: 'pem' }),
    rsa.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: random(16) }),
    rsa.export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: random(16) }),
    ec.export({ type: 'sec1', format: 'pem' }),
    ed.export({ type: 'pkcs8', format: 'pem' }),
  ] as string[]
})()

test('locations are not credentials: a URL, a path, or a setting named for one', () => {
  expect(secretsIn(`AUTH_TOKEN_URL=https://auth.example.net/oauth/${random(24)}`, true)).toEqual([])
  expect(secretsIn(`JWT_SECRET_PATH=/run/secrets/${random(24)}`, true)).toEqual([])
  expect(secretsIn(`"secretName": "${random(28)}"`, true)).toEqual([])
  expect(secretsIn(`API_KEY_FILE=./keys/${random(20)}.json`, true)).toEqual([])
})

test("a Firebase web config's apiKey is public, named in the evidence; a Google key elsewhere fails", async () => {
  const key = `AIza${random(35)}`
  const firebase = await check({
    'src/firebase.ts': `export const app = initializeApp({\n  apiKey: '${key}',\n  authDomain: 'acme.firebaseapp.com',\n})\n`,
  })
  expect(firebase.state).toBe('pass')
  expect(firebase.evidence).toEndWith('1 Firebase web apiKey not counted (public by design: src/firebase.ts:2)')
  const maps = await check({ 'src/maps.ts': `export const mapsKey = '${key}'\n` })
  expect(maps.state).toBe('fail')
  expect(maps.evidence).toContain('google-api-key in src/maps.ts:1')
})

test('made-up keys in test fixtures are not counted; a real-looking key is, fixture or not', async () => {
  const outcome = await check({
    'test/fixtures/key.pem': pem('MIIBfakefakefake'),
    'src/sign.test.ts': `const key = \`${pem('...')}\``,
    'test/fixtures/settings.yml': `session_secret: ${hex()}\n`,
  })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('3 made-up values in test fixtures not counted')
  const real = await check({ 'test/fixtures/key.pem': pem(KEY_BODY()) })
  expect(real.state).toBe('fail')
  expect(real.evidence).toContain('private-key in test/fixtures/key.pem:1')
})

test('junk: a real key outside fixtures still fails, even named like a fixture value', async () => {
  const outcome = await check({ 'config/key.pem': pem(`FAKE${KEY_BODY()}`) })
  expect(outcome.state).toBe('fail')
  expect(fakePem(pem(KEY_BODY()).split('\n'), 0)).toBe(false)
})

// The fail-open this guards against: words were read in the key's own base64, so a random key that spelled `test`
// (about one in 250) was made up in a fixture, and a real key passed.
test('junk: a real key whose base64 spells a made-up word is still a key, in a fixture too', async () => {
  for (const word of ['test', 'fake', 'TEST', 'Fake']) {
    const body = keyBody(7, word)
    expect(body.replace(/\n/g, '').slice(800, 804)).toBe(word)
    expect(fakePem(pem(body).split('\n'), 0)).toBe(false)
  }
  const outcome = await check({ 'test/fixtures/key.pem': pem(keyBody(7, 'test')) })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('private-key in test/fixtures/key.pem:1')
})

test('real keys of every PEM format are keys however a file writes them: bare, in a JSON string, joined in quotes', () => {
  for (const key of REAL_KEYS) {
    const lines = key.trim().split('\n')
    expect(fakePem(lines, 0)).toBe(false)
    expect(fakePem([`{ "private_key": ${JSON.stringify(key)} }`], 0)).toBe(false)
    const joined = lines.map((line, i) => `  '${line}\\n'${i < lines.length - 1 ? ' +' : ''}`)
    expect(fakePem(joined, 0)).toBe(false)
  }
})

test('a made-up key is told by its shape or by a note outside its base64', () => {
  const at = (text: string) => fakePem(text.split('\n'), 0)
  // not base64, cut short, or base64 of no key
  expect(at(pem('MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC...'))).toBe(true)
  expect(at(pem(KEY_BODY().slice(0, 600)))).toBe(true)
  expect(at(pem(lines64('MIIE'.padEnd(1600, 'A'))))).toBe(true)
  expect(at(pem(lines64(btoa(random(1200)))))).toBe(true)
  expect(at(pem(KEY_BODY()).replace('-----END', ''))).toBe(true)
  // a note, in a comment or in a string of words, names it made up
  expect(at(pem(`# fake key for tests\n${KEY_BODY()}`))).toBe(true)
  expect(at(pem(`"dummy key, do not use"\n${KEY_BODY()}`))).toBe(true)
  // an OpenSSH key needs its magic, a PGP key its packet and checksum
  const openssh = (bytes: string) => [`-----BEGIN OPENSSH ${'PRIVATE'} KEY-----`, lines64(btoa(bytes)), `-----END OPENSSH ${'PRIVATE'} KEY-----`].join('\n')
  expect(at(openssh(`openssh-key-v1\0${random(400)}`))).toBe(false)
  expect(at(openssh(random(400)))).toBe(true)
})

// The fail-open this guards against: a marker word read anywhere in a value made a random secret that spelled one
// (`your`, `xxx`, `example`, `todo`) a placeholder, so it passed.
test('junk: a random secret that spells a placeholder word is still a secret: in config, in a database URL, by a key rule', async () => {
  for (const word of ['your', 'xxx', 'example', 'changeme', 'replace', 'placeholder', 'dummy', 'sample', 'todo', 'fixme', 'redacted']) {
    const value = `${random(12)}${word}${random(12)}`
    expect([word, secretsIn(`API_TOKEN=${value}`, true)]).toEqual([word, ['high-entropy-value']])
    expect([word, secretsIn(`DATABASE_URL=${dsnOf(value, 'db.acme.io:5432/app')}`, true)]).toEqual([word, ['database-url-password']])
  }
  const outcome = await check({ 'config.json': `{\n  "apiToken": "${random(12)}your${random(12)}"\n}\n` })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('high-entropy-value in config.json:2')
})

test('junk: a shell default is read as the value it is, and a short number by a word is a chosen password', () => {
  const value = random(24)
  expect(secretsIn(`API_TOKEN=\${API_TOKEN:-${value}}`, true)).toEqual(['high-entropy-value'])
  expect(secretsIn(`DATABASE_URL=${dsnOf(`\${DB_PASSWORD:-${value}}`, 'db.acme.io/app')}`, true)).toEqual(['database-url-password'])
  // a strong password on a private name (a compose or cluster service) may be production's; a whole counted run is a password
  for (const host of ['supabase_db', 'prod-db', 'postgres-primary', 'pg-prod-01', 'mongo-0,mongo-1', 'redis-master', 'rabbitmq'])
    expect([host, secretsIn(`DATABASE_URL=${dsnOf(random(20), `${host}:5432/app`)}`, true)]).toEqual([host, ['database-url-password']])
  for (const counted of [['123', '456'].join(''), ['1234', '5678'].join('')])
    expect([counted, secretsIn(`DATABASE_URL=${dsnOf(counted, 'prod.acme.io/app')}`, true)]).toEqual([counted, ['database-url-password']])
  for (const chosen of CHOSEN)
    expect([chosen, secretsIn(`DATABASE_URL=${dsnOf(chosen, 'prod.acme.io/app')}`, true)]).toEqual([chosen, ['database-url-password']])
})

test('placeholders in a value or a database URL pass by their whole shape', () => {
  for (const value of ['your_api_token_here', '<token>', '${API_TOKEN}', 'xxxxxxxxxxxxxxxxxxxxxxxx', 'changeme', '[YOUR-TOKEN]'])
    expect([value, secretsIn(`API_TOKEN=${value}`, true)]).toEqual([value, []])
  for (const value of ['your-super-secret-jwt-token-with-at-least-32-characters-long', 'replace-with-a-long-random-string', '${API_TOKEN:-}'])
    expect([value, secretsIn(`API_TOKEN=${value}`, true)]).toEqual([value, []])
  expect(
    secretsIn(
      `DATABASE_URL=${dsnOf(['npg', 'x'.repeat(12)].join('_'), 'ep-xxx-xxx-123456.us-east-2.aws.neon.tech/neondb', 'neondb_owner', 'postgresql')}`,
      true,
    ),
  ).toEqual([])
  expect(secretsIn(`DATABASE_URL=${dsnOf('postgres', 'supabase_db:5432/postgres', 'postgres')}`, true)).toEqual([])
  expect(secretsIn(`DATABASE_URL=${dsnOf(random(20), 'localhost:5432/app')}`, true)).toEqual([])
  for (const blank of [['your', 'password'].join('_'), '<password>', '${DB_PASSWORD}', 'changeme', '****'])
    expect([blank, secretsIn(`DATABASE_URL=${dsnOf(blank, 'db.acme.io:5432/app')}`, true)]).toEqual([blank, []])
})

test("a made-up database password on reserved example hosts isn't a secret; a real host or a human password is", () => {
  // written at run time, so no line of this file is a credential a scanner flags
  const fake = 'pass'
  const human = ['Summer', '2024!'].join('')
  const dsn = (scheme: string, password: string, rest: string) => [scheme, '://app:', password, '@', rest].join('')
  for (const url of ['postgres://u:p@db.example.com:6432/site', 'postgres://user:pass@db.example.com/x', 'mysql://app:secret@mysql.test/app'])
    expect(secretsIn(`const url = '${url}'`, false)).toEqual([])
  for (const url of [
    `postgres://app:${random(24)}@db.example.com:5432/app`,
    `postgres://app:${human}@db.example.com/app`,
    `postgres://app:${fake}@db.uteg.net:5432/app`,
    `postgres://app:${fake}@prod-db.acme.io,db.example.com/app`,
    `postgres://app:${fake}@db.example.com:5432,prod-db.acme.io:5432/app`,
    `postgres://app:${'p'}@ss@prod.acme.io@x.example.com/app`,
    `${dsn('postgres', fake, 'db.example.com/x')}', b = '${dsn('postgres', random(10), 'prod.acme.io/y')}`,
    `redis://:${random(10)}@cache.acme.io:6379`,
    dsn('postgresql+psycopg2', random(10), 'db.acme.io/app'),
  ])
    expect(secretsIn(`DATABASE_URL=${url}`, true)).toEqual(['database-url-password'])
})

test("a test file's database URL on reserved hosts is a fixture, any password; on a real host it is a finding", async () => {
  const outcome = await check({
    'src/db.test.ts': "poolConnection('postgres://u:se#cret@db.example.com/site')\n",
    'src/real.test.ts': `poolConnection('postgres://u:${'se#cret'}@db.acme.io/site')\n`,
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('database-url-password in src/real.test.ts:1')
  expect(outcome.evidence).not.toContain('src/db.test.ts:1 ')
  expect(outcome.evidence).toContain('made-up values in test fixtures not counted (src/db.test.ts:1')
})

test('placeholders the precision corpus found are not secrets (2026-12-12): blank DB URLs, env references, PEM headers with no key', async () => {
  const header = `-----BEGIN ${'PRIVATE'} KEY-----`
  const outcome = await check({
    'README.md': 'Set `DATABASE_URL=postgres://user:pass@host:5432/db` or `postgresql://USER:PASSWORD@HOST.neon.tech/neondb`.\n',
    'crowdin.yml': 'api_token_env: "CROWDIN_PERSONAL_TOKEN"\n',
    'agent/opencode.json': '{ "provider": { "apiKey": "{env:OPENAI_API_KEY}" } }\n',
    'src/analytics.ts': `const raw = key.replace(/${header}/, '').trim()\n`,
    'src/github.ts': `throw new Error('expected a PEM like ${header}\\\\nMIIEpAIBAAKCAQEA...')\n`,
    'packages/db/dist/index.js': 'throw new Error("set DATABASE_URL, e.g. postgres://user:password@hostname:5432/db")\n',
  })
  expect(outcome).toMatchObject({ state: 'pass', evidence: expect.stringContaining('2 PEM headers with no key after them not counted') })
})

test('junk: a real password on a real host is still a secret, in a README too', async () => {
  const outcome = await check({ 'README.md': 'DATABASE_URL=postgres://app:Xk9#2mPq7v@db.acme.io/site\n' })
  expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('database-url-password in README.md:1') })
})

test('junk: an all-caps key, a base32 seed and a passphrase are secrets, not variable names', () => {
  for (const line of [
    'OTP_SECRET=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXQ',
    'API_KEY=K7Q2M9X4P8R1T6W3Z5B0N2V8',
    'DB_PASSWORD=correct-horse-battery-staple-orbit',
    '# PAYMENT_API_KEY=pk9Xq2LmV7tR4sW8yB3nC6dF1gH5jK0z',
  ])
    expect(secretsIn(line, true)).toEqual(['high-entropy-value'])
  expect(secretsIn('api_token_env: "CROWDIN_PERSONAL_TOKEN"', true)).toEqual([])
})
