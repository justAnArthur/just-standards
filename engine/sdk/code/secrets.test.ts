import { expect, test } from 'bun:test'
import { placeholder } from './secrets.ts'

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
]

// The fail-open this guards against: a marker read anywhere in a value made a random key that spelled one a placeholder.
test('a random secret that spells a marker word is a secret, wherever the word sits', () => {
  for (const [i, word] of MARKERS.entries()) {
    const head = randomRun(i + 1, 12)
    const tail = randomRun(i + 101, 12)
    for (const value of [
      ['sk', 'live', `${head}${word}${tail}`].join('_'),
      `${head}${word}${tail}`,
      `${word}${head}${tail}`,
      `${head}${tail}${word}`,
      ['re', `${head}${word}${tail}`].join('_'),
    ])
      expect([value, placeholder(value)]).toEqual([value, false])
  }
})

test('a placeholder is told by its whole shape', () => {
  const shapes = [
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
    'CHANGE_ME',
    'your-api-key',
    'your_api_key_here',
    'YOUR_SECRET_KEY',
    'yourkeyhere',
    'put-your-token-here',
    'replace_with_your_key',
    '<your-key>',
    '<token>',
    '<from the provider dashboard>',
    '[YOUR-TOKEN]',
    '{your-key}',
    '"your-key"',
    '${API_KEY}',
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
  ]
  for (const value of shapes) expect([value, placeholder(value)]).toEqual([value, true])
})

test('words alone are not a placeholder without one that says so; a caller adds its own', () => {
  for (const value of ['secret', 'password', 'mypassword', 'sk_live', 'test-key', 'api-token']) expect([value, placeholder(value)]).toEqual([value, false])
  expect(placeholder('local-test-secret', ['local', 'test'])).toBe(true)
  expect(placeholder(`local${randomRun(9, 24)}`, ['local'])).toBe(false)
})
