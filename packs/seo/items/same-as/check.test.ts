import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import sameAs, { profileKey } from './check.ts'

const sites: ReturnType<typeof site>[] = []
const run = async (footer: string, data?: unknown, main = '') => {
  const ld =
    data === undefined
      ? ''
      : `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Hotel', name: 'Acme', url: '/', sameAs: data })}</script>`
  const served = site({
    '/': html(`<title>Acme</title><meta property="og:site_name" content="Acme Hotel">${ld}`, `<main><h1>Acme</h1>${main}</main><footer>${footer}</footer>`),
  })
  sites.push(served)
  return (await sameAs(served.ctx())).state
}
const facebook = '<a href="https://www.facebook.com/AcmeHotel/?ref=footer">Facebook</a>'
const instagram = '<a href="https://instagram.com/acmehotel">Instagram</a>'
afterAll(() => sites.forEach(({ server }) => server.stop(true)))

describe('met', () => {
  test('the linked profile, spelled its own way', async () => expect(await run(facebook, 'https://facebook.com/acmehotel')).toBe('pass'))
  test('some of the profiles', async () => expect(await run(facebook + instagram, ['https://instagram.com/acmehotel/'])).toBe('pass'))
  test('a register entry, with no profile linked', async () => expect(await run('', ['https://www.wikidata.org/wiki/Q42'])).toBe('pass'))
})
describe('not applicable', () => {
  test('no profile at all', async () => expect(await run('<a href="/contact">Contact</a>')).toBe('na'))
  test('a share button, a post, and a profile an article links', async () =>
    expect(
      await run(
        '<a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a><a href="https://x.com/intent/post">Post</a>',
        undefined,
        '<a href="https://github.com/other">other</a>',
      ),
    ).toBe('na'))
})
describe('junk: not met', () => {
  test('profiles the data does not name', async () => expect(await run(facebook)).toBe('fail'))
  test('a network’s front page', async () => expect(await run(facebook, ['https://facebook.com/'])).toBe('fail'))
  test('an empty entry, and no address', async () => {
    expect(await run(facebook, [''])).toBe('fail')
    expect(await run(facebook, ['@acmehotel'])).toBe('fail')
  })
  test('the site itself', async () => expect(await run(facebook, ['http://localhost:1/about'])).toBe('fail'))
})
test('a list with one good profile stands, whatever else is in it', async () => {
  expect(await run(facebook, ['https://facebook.com/acmehotel', 'http://localhost:1/', ''])).toBe('pass')
})
test('who runs the site is found where the data keeps it', async () => {
  const profile = { '@type': 'Hotel', name: 'Acme', sameAs: ['https://facebook.com/acmehotel'] }
  const data = (value: unknown) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...(value as object) })}</script>`
  expect(await run(facebook, undefined, data({ '@type': 'WebPage', about: profile }))).toBe('pass')
  expect(await run(facebook, undefined, data({ '@type': 'WebPage', isPartOf: { '@type': 'WebSite', publisher: profile } }))).toBe('pass')
  expect(await run('<div itemscope itemtype="https://schema.org/Hotel"><a itemprop="sameAs" href="https://facebook.com/acmehotel">Facebook</a></div>')).toBe(
    'pass',
  )
})
test('an agency whose name shares a word with the site is not the site', async () =>
  expect(await run('Made by <a href="https://facebook.com/hotelmarketingpro">Hotel Marketing Pro</a>')).toBe('manual'))
test('a web studio credited in the footer is not the site', async () =>
  expect(await run('Made by <a href="https://linkedin.com/company/webstudio">Web Studio</a>')).toBe('manual'))
test('only what stands for the site counts, not an author', async () => {
  const author = (url: string) =>
    `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Person', name: 'admin', sameAs: [url] })}</script>`
  expect(await run(facebook, 'https://facebook.com/acmehotel', author('http://localhost:1/'))).toBe('pass')
  expect(await run(facebook, [], author('https://x.com/admin'))).toBe('fail')
})
test('an address with broken escapes is read as it is', async () =>
  expect(await run('<a href="https://facebook.com/caf%E9acmehotel">Facebook</a>')).toBe('fail'))
test('a profile has one key', () => {
  expect(profileKey('https://twitter.com/Acme')).toBe(profileKey('https://x.com/acme/'))
  expect(profileKey('https://sk.linkedin.com/company/acme')).toBe('linkedin.com/company/acme')
  expect(profileKey('https://facebook.com/profile.php?id=12')).toBe('facebook.com/12')
  expect(profileKey('https://acme.example/')).toBeUndefined()
})
