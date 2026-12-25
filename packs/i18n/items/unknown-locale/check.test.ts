import { afterAll, expect, test } from 'bun:test'
import { site } from 'just-standards/sdk/testing/web'
import { bilingual, monolingual } from '../../fixture.ts'
import unknownLocale from './check.ts'

const good = bilingual(true)
const bad = bilingual(false)
const one = monolingual()
afterAll(() => [good, bad, one].forEach(s => s.server.stop(true)))

test('404 for a made-up locale passes; a page rendered for it fails', async () => {
  expect(await unknownLocale(good.ctx())).toEqual({ state: 'pass', evidence: '/xx/ 404, /zz-ZZ/ 404, /xx/kontakt 404, /fi/ 404: an unknown locale is a 404' })
  const outcome = await unknownLocale(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("/xx/ answered 200: a page in a language the site doesn't have, not a 404")
  expect(outcome.evidence).toContain("/zz-ZZ/ answered 200: a page in a language the site doesn't have, not a 404")
})

test('junk: 404 for the two probed prefixes only, while a real language and a deep path redirect home, fails', async () => {
  const junk = site({
    '/': o => `<html lang="sk"><head><link rel="alternate" hreflang="en" href="${o}/en"></head><body></body></html>`,
    '/en': '<html lang="en"></html>',
    '/xx/': () => new Response('no', { status: 404 }),
    '/zz-ZZ/': () => new Response('no', { status: 404 }),
    '/xx/kontakt': () => Response.redirect('/', 302),
    '/fi/': () => Response.redirect('/', 302),
  })
  const outcome = await unknownLocale(junk.ctx())
  junk.server.stop(true)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/xx/kontakt answered 200 (redirected to /)')
  expect(outcome.evidence).toContain('/fi/ answered 200 (redirected to /)')
})

test('a single-language site is not applicable', async () => {
  expect((await unknownLocale(one.ctx())).state).toBe('na')
})

test("a refusal of a made-up locale, plain or a challenge under a 200, is couldn't measure, never not met", async () => {
  for (const answer of [
    () => new Response('no', { status: 403 }),
    () => new Response('Just a moment...', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
  ]) {
    const shut = site({
      '/': o => `<html lang="sk"><head><link rel="alternate" hreflang="en" href="${o}/en"></head><body></body></html>`,
      '/xx/': answer,
    })
    try {
      expect(await unknownLocale(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused' })
    } finally {
      shut.server.stop(true)
    }
  }
})
