import { afterAll, expect, test } from 'bun:test'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { site } from 'just-standards/sdk/testing/web'
import { bilingual, monolingual } from '../../fixture.ts'
import switcherKeepsPage from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

const good = bilingual(true)
const bad = bilingual(false)
const one = monolingual()
const page = (lang: string, head: string, body: string) => `<!doctype html><html lang="${lang}"><head>${head}</head><body>${body}</body></html>`
// languages declared on the home page only; the inner pages offer no way across
const homeOnly = site({
  '/': o => page('sk', `<link rel="alternate" hreflang="en" href="${o}/en">`, '<a href="/en">English</a><a href="/flotila">Flotila</a>'),
  '/en': page('en', '', '<h1>Car rental</h1>'),
  '/flotila': page('sk', '', '<h1>Flotila</h1>'),
})
// One host per language: Slovak on the site's own host, German and English on their own hosts, linked across by the switcher.
const DE = 'https://de.forwarding.test'
const EN = 'https://en.forwarding.test'
const hosts = (switcher: string) =>
  site({
    '/': o =>
      page(
        'sk',
        `<link rel="alternate" hreflang="sk" href="${o}/"><link rel="alternate" hreflang="de" href="${DE}/"><link rel="alternate" hreflang="en" href="${EN}/">`,
        `<a href="${DE}/">DE</a><a href="${EN}/">EN</a><a href="/kontakt">Kontakt</a>`,
      ),
    '/kontakt': o =>
      page(
        'sk',
        `<link rel="alternate" hreflang="sk" href="${o}/kontakt"><link rel="alternate" hreflang="de" href="${DE}/kontakt"><link rel="alternate" hreflang="en" href="${EN}/contact">`,
        `<nav>${switcher}</nav><h1>Kontakt</h1>`,
      ),
  })
const specific = `<a href="${DE}/kontakt">DE</a><a href="${EN}/contact">EN</a>`
// the links to each language's home, shown before the switcher hydrates and without JavaScript
const fallback = `<a href="${DE}/">DE</a><a href="${EN}/">EN</a>`
const crossHost = hosts(specific)
const withFallback = hosts(fallback + specific)
const fallbackOnly = hosts(fallback)
const unrelated = hosts('<a href="https://en.wikipedia.org/wiki/Freight_forwarder">EN</a><a href="https://partner.example/de">Deutsch</a>')
afterAll(() => [good, bad, one, homeOnly, crossHost, withFallback, fallbackOnly, unrelated].forEach(s => s.server.stop(true)))

test('a switcher that links the same page passes; going home is fine where the page has no counterpart', async () => {
  const outcome = await switcherKeepsPage(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('the switcher keeps the page on 3 of 3 inner pages')
})

test("a switcher that goes to the other language's home fails, naming the page's alternate", async () => {
  const outcome = await switcherKeepsPage(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/flotila: the en link goes to /en, not to /en/fleet, its hreflang en')
  expect(outcome.evidence).toContain('/en/fleet: the sk link goes to /, not to /flotila, its hreflang sk')
  expect(outcome.evidence).not.toContain('/blog/novinka')
})

test('junk: no switcher links on any inner page fails', async () => {
  expect(await switcherKeepsPage(homeOnly.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('has language switcher links in its HTML as served'),
  })
})

test("a site with one host per language passes when the switcher links the page's counterpart on the other hosts", async () => {
  expect(await switcherKeepsPage(crossHost.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('1 of 1 inner pages') })
})

test("links to each language's home beside the page-specific ones are a fallback, not a problem", async () => {
  expect((await switcherKeepsPage(withFallback.ctx())).state).toBe('pass')
})

test("junk: only links to the other hosts' homes fails, naming the page's alternate", async () => {
  const outcome = await switcherKeepsPage(fallbackOnly.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`/kontakt: the de link goes to ${DE}/, not to ${DE}/kontakt, its hreflang de`)
  expect(outcome.evidence).toContain(`/kontakt: the en link goes to ${EN}/, not to ${EN}/contact, its hreflang en`)
})

test('junk: links labelled with a language to unrelated sites are no switcher', async () => {
  expect(await switcherKeepsPage(unrelated.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('none of 1 inner pages has language switcher links in its HTML as served'),
  })
})

test('a single-language site is not applicable', async () => {
  expect((await switcherKeepsPage(one.ctx())).state).toBe('na')
})
