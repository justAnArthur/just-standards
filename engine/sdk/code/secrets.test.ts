import { expect, test } from 'bun:test'
import { literal, placeholder, placeholderHost, realPassword, urlPasswords } from './secrets.ts'

/** Random-looking characters from a seeded generator: the same on every run, built here so the repo holds no key. */
function randomRun(seed: number, length: number) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let state = seed
  return Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) >>> 0
    return alphabet[(state >>> 16) % alphabet.length]
  }).join('')
}
const MARKERS = [
  'xxx',
  'XXXX',
  'your',
  'YOUR',
  'Your',
  'changeme',
  'change',
  'example',
  'replace',
  'placeholder',
  'dummy',
  'sample',
  'todo',
  'fixme',
  'redacted',
  'fake',
  'here',
  '...',
  '0000',
  '123456',
]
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

const holds = (values: string[], expected: boolean, markers: string[] = []) => {
  for (const value of values) expect([value, placeholder(value, markers)]).toEqual([value, expected])
}

// The fail-open this guards against: a marker read anywhere in a value made a random key that spelled one a placeholder.
test('a random secret that spells a marker word is a secret, wherever the word sits', () => {
  for (const [i, word] of MARKERS.entries()) {
    const head = randomRun(i + 1, 12)
    const tail = randomRun(i + 101, 12)
    holds(
      [
        ['sk', 'live', `${head}${word}${tail}`].join('_'),
        `${head}${word}${tail}`,
        `${word}${head}${tail}`,
        `${head}${tail}${word}`,
        ['re', `${head}${word}${tail}`].join('_'),
      ],
      false,
    )
  }
  // a marker counts as a whole word, never inside one
  holds(['there', 'yourkeyhere', 'Example_Real_Pass_99'], false)
})

test('a placeholder is told by its whole shape', () => {
  holds(
    [
      '',
      '  ',
      'x',
      'xxx',
      'XXXXXXXX',
      '***',
      '...',
      '-',
      '0000',
      'changeme',
      'change-me',
      'ChangeMe',
      'CHANGE_ME',
      'your-api-key',
      'your_api_key_here',
      'YOUR_SECRET_KEY',
      'put-your-token-here',
      'replace_with_your_key',
      '<your-key>',
      '<token>',
      '<from the provider dashboard>',
      '[YOUR-TOKEN]',
      '{your-key}',
      '"your-key"',
      '${API_KEY}',
      '${API_KEY:-}',
      '${API_KEY:-your-key-here}',
      '{{ secrets.API_KEY }}',
      '$API_KEY',
      '%API_KEY%',
      '$(cat /run/secrets/key)',
      'process.env.API_KEY',
      '{env:API_KEY}',
      ['sk', 'test', 'x'.repeat(24)].join('_'),
      ['sk', 'live', 'X'.repeat(24)].join('_'),
      ['sk', 'test', 'your', 'key', 'here'].join('_'),
      ['re', 'your', 'key', 'here'].join('_'),
      ['sk', 'live', '${STRIPE_KEY}'].join('_'),
      ['pk', 'test', '1234567890'].join('_'),
      'redacted',
      'TODO',
      'dummy-secret',
      'example-token-123',
      // honest placeholders of real projects: English words, a short number among them
      'your-super-secret-jwt-token-with-at-least-32-characters-long',
      'your-32-character-secret-goes-here',
      'your-github-personal-access-token',
      'replace-with-a-long-random-string',
      'change-this-secret-in-production',
      'Dev-Secret-Change-In-Production',
      'supersecret-change-in-production-1',
    ],
    true,
  )
  holds(['LocalDevelopmentSecretKey', 'local-test-secret'], true, ['local'])
})

test('words or a short number alone are no placeholder: one word must say it is a blank', () => {
  holds(['secret', 'password', 'mypassword', 'sk_live', 'test-key', 'api-token', 'LocalDevelopmentSecretKey'], false)
  holds([...CHOSEN, '123', '84629175'], false)
  holds([`local${randomRun(9, 24)}`], false, ['local'])
})

test('a shell default is read as the value it is', () => {
  const key = ['sk', 'live', randomRun(3, 24)].join('_')
  expect(literal(`\${STRIPE_KEY:-${key}}`)).toBe(key)
  for (const form of [':-', '-', ':=', '=']) holds([`\${STRIPE_KEY${form}${key}}`, `\${TOKEN${form}${randomRun(4, 24)}}`], false)
})

test('a URL password: a placeholder, local or an obvious fake on reserved or placeholder hosts is none; a strong one on any host counts', () => {
  const real = (url: string) => urlPasswords(url, true).some(realPassword)
  const strong = randomRun(5, 20)
  for (const url of [
    dsnOf('password', 'db.example.com:5432/app', 'user'),
    dsnOf(['your', 'password'].join('_'), 'db.acme.io/app'),
    dsnOf('${DB_PASSWORD}', 'db.acme.io/app'),
    dsnOf(strong, 'localhost:5432/app'),
    dsnOf(strong, 'supabase_db:5432/postgres'),
    dsnOf(strong, 'my-compose-db:5432/app'),
    dsnOf(['npg', 'x'.repeat(12)].join('_'), 'ep-xxx-xxx-123456.us-east-2.aws.neon.tech/neondb', 'neondb_owner', 'postgresql'),
    dsnOf('pass', 'ep-xxx-xxx-123456.us-east-2.aws.neon.tech/dbname', 'alex', 'postgresql'),
    dsnOf('pass', 'HOST.neon.tech/app'),
  ])
    expect([url, real(url)]).toEqual([url, false])
  for (const url of [
    dsnOf(strong, 'db.example.com:5432/app'),
    ...CHOSEN.map(chosen => dsnOf(chosen, 'prod.acme.io/app')),
    dsnOf('pass', 'db.acme.io/app'),
    dsnOf(`\${DB_PASSWORD:-${strong}}`, 'db.acme.io/app'),
    dsnOf(strong, 'smtp.acme.io:587', 'mailer', 'smtp'),
  ])
    expect([url, real(url)]).toEqual([url, true])
  expect(['ep-xxx-xxx-123456.aws.neon.tech', 'HOST.neon.tech', 'your-db.acme.io'].every(placeholderHost)).toBe(true)
  expect(['ep-cool-darkness-a1b2c3.aws.neon.tech', 'db.example.com', 'prod.acme.io'].some(placeholderHost)).toBe(false)
})
