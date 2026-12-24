import { describe, expect, test } from 'bun:test'
import { withoutSecrets } from './index.ts'

const PASSWORD = 'abcd EFGH 1234 ijkl MNOP 5678'
const base64 = (text: string) => Buffer.from(text).toString('base64')

describe('withoutSecrets', () => {
  for (const [how, shown] of [
    ['as it is', PASSWORD],
    ['without its spaces', PASSWORD.replaceAll(' ', '')],
    ['in an address', encodeURIComponent(PASSWORD)],
    ['in a form', PASSWORD.replaceAll(' ', '+')],
    ['in base64', base64(PASSWORD)],
    ['as the login it is sent as', base64(`norma:${PASSWORD}`)],
    ['as that login without spaces', base64(`norma:${PASSWORD.replaceAll(' ', '')}`)],
    ['split by a line break', PASSWORD.replace('1234', '12\n34')],
    ['in base64, wrapped', base64(`norma:${PASSWORD}`).replace(/(.{20})/g, '$1\n')],
  ] as const)
    test(`takes out a held value ${how}`, () => {
      const text = withoutSecrets(`before ${shown} after`, [PASSWORD, `norma:${PASSWORD}`])
      expect(text).toStartWith('before ***')
      expect(text).toEndWith(' after')
      expect(text).not.toMatch(/abcd|EFGH|5678|bm9ybWE/)
    })

  test('reads a held value as text, not as a pattern', () => {
    expect(withoutSecrets('it says a+b(c)[d]$1^ here', ['a+b(c)[d]$1^'])).toBe('it says *** here')
    expect(withoutSecrets('q=%2Fk%2by%2F12', ['/k+y/12xx'])).toBe('q=%2Fk%2by%2F12')
    expect(withoutSecrets('q=%2fk%2by%2f12xx', ['/k+y/12xx'])).toBe('q=***')
  })

  test('takes out what looks like a secret, held or not', () => {
    expect(withoutSecrets('fetch https://bot:s3cr3t-word@git.acme.io/x failed')).toBe('fetch https://bot:***@git.acme.io/x failed')
    expect(withoutSecrets('read\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nIBAAKC\n-----END RSA PRIVATE KEY-----\nand went on')).toBe(
      'read\n(a private key was left out)\nand went on',
    )
    expect(withoutSecrets('-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQdGBF\n=aB3d\n-----END PGP PRIVATE KEY BLOCK-----\nend')).toBe(
      '(a private key was left out)\nend',
    )
    expect(withoutSecrets('cut -----BEGIN PRIVATE KEY-----\nMIIEow')).toBe('cut (a private key was left out)')
    expect(withoutSecrets(`auth ghp_${'a1B2c3D4e5'.repeat(4)}\nfor good`)).toBe('(a line with a secret was left out)\nfor good')
  })

  test('leaves words alone: a short or empty value is no secret', () => {
    expect(withoutSecrets('no space left on device', ['', ' ', 'space', 'no', '       '])).toBe('no space left on device')
  })
})
