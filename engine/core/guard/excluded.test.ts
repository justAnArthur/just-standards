import { afterEach, describe, expect, test } from 'bun:test'
import { setEnv } from '../env/index.ts'
import {
  assertPublic,
  ExcludedHostError,
  excludeHosts,
  excluding,
  guarding,
  isExcluded,
  LEFT_ALONE,
  publicAddress,
  scannable,
  withoutExcluded,
} from './index.ts'

afterEach(() => excludeHosts([]))

describe('hosts to leave alone', () => {
  test('a domain and everything under it, however either is written; no other', () => {
    excludeHosts(['Shop.Example', '', 'www.other.example', 'žltý.example', '192.0.2.7'])
    for (const host of ['shop.example', 'SHOP.example.', 'www.shop.example', 'a.b.shop.example', 'other.example', 'www.other.example', '192.0.2.7'])
      expect([host, isExcluded(host)]).toEqual([host, true])
    expect(isExcluded(new URL('https://www.žltý.example/').hostname)).toBe(true)
    for (const host of ['example', 'workshop.example', 'shop.example.net', 'shop.example.evil.test', '192.0.2.8'])
      expect([host, isExcluded(host)]).toEqual([host, false])
  })

  test('www. is taken off a name, never leaving a whole ending', () => {
    excludeHosts(['www.com'])
    expect([isExcluded('www.com'), isExcluded('shop.com')]).toEqual([true, false])
  })

  test('its addresses in a text read "another site", every other stays', () => {
    const text =
      'see https://www.shop.example/a?b=1 (on /x), Shop.example:8080, me@shop.example, wss://a.shop.example/s; not https://workshop.example/a.b 1.5 s'
    expect(withoutExcluded(text)).toBe(text)
    excludeHosts(['shop.example'])
    expect(withoutExcluded(text)).toBe('see another site (on /x), another site, me@another site, another site not https://workshop.example/a.b 1.5 s')
  })

  test('a list takes the place of the one before, and none is none', () => {
    excludeHosts(['shop.example'])
    excludeHosts(['other.example'])
    expect([isExcluded('shop.example'), isExcluded('other.example'), excluding()]).toEqual([false, true, true])
    excludeHosts([])
    expect([isExcluded('other.example'), excluding()]).toEqual([false, false])
  })

  test('an entry that is no domain is refused by its place, never its text, and the list before stays', () => {
    excludeHosts(['shop.example'])
    for (const bad of ['https://secret.example', 'secret.example/path', 'secret.example:443', 'me@secret.example', 'secret example', '*.', '# secret']) {
      const thrown = (() => {
        try {
          excludeHosts(['fine.example', '', bad])
        } catch (error) {
          return (error as Error).message
        }
      })()
      expect([bad, thrown]).toEqual([bad, 'entry 3 of the hosts to leave alone is not a domain'])
    }
    expect([isExcluded('shop.example'), isExcluded('fine.example')]).toEqual([true, false])
  })

  test('is refused before its name is looked up, and the error names no host; also where every private host is let through', async () => {
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: '*' })
    try {
      expect(guarding()).toBe(false)
      excludeHosts(['no-such-name.invalid'])
      expect(guarding()).toBe(true)
      for (const ask of [publicAddress, assertPublic, scannable]) {
        const thrown = await ask('https://www.no-such-name.invalid/').then(
          () => undefined,
          (error: Error) => error,
        )
        expect(thrown).toBeInstanceOf(ExcludedHostError)
        expect(thrown!.message).toBe(LEFT_ALONE)
        expect(JSON.stringify(thrown, Object.getOwnPropertyNames(thrown)).replace(/"stack":"[^"]*"/, '')).not.toContain('no-such-name')
      }
    } finally {
      restore()
    }
  })
})
