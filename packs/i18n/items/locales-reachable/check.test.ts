import { afterAll, describe, expect, test } from 'bun:test'
import { site } from 'just-standards/sdk/testing/web'
import { bilingual, monolingual } from '../../fixture.ts'
import { isLanguage, localesOf } from '../../locales.ts'
import localesReachable from './check.ts'

const good = bilingual(true)
const bad = bilingual(false)
const one = monolingual()
const slovak =
  '<h1>Požičovňa áut</h1><p>Sme požičovňa áut v Bratislave a na letisku. Ponúkame autá pre rodiny aj firmy, ktoré sa dajú vyzdvihnúť už ráno. Ceny sú bez skrytých poplatkov a pri dlhšom prenájme máme zľavy pre stálych zákazníkov. Môžete si vybrať auto, ktoré vám vyhovuje, alebo nám zavolajte.</p>'
const page = (lang: string, switcher: string) => `<!doctype html><html lang="${lang}"><head></head><body><nav>${switcher}</nav>${slovak}</body></html>`
// the cheapest second language: the Slovak home again, under lang="en" and an English switcher label
const clone = site({ '/': page('sk', '<a href="/en">English</a>'), '/en': page('en', '<a href="/">Slovensky</a>') })
afterAll(() => [good, bad, one, clone].forEach(s => s.server.stop(true)))

describe('localesOf', () => {
  test('from <html lang>, hreflang and the switcher, one per language', async () => {
    const html = `<html lang="sk-SK"><head><link rel="alternate" hreflang="en-GB" href="/en"><link rel="alternate" hreflang="x-default" href="/"></head>
      <body><a href="/de">Deutsch</a><a href="/it-sluzby">IT</a><a href="/cs" lang="cs">CZ</a><a href="https://other.example/fr">Français</a></body></html>`
    const locales = await localesOf('https://acme.sk/', html)
    expect(locales.map(l => [l.code, l.home, l.via.join('+')])).toEqual([
      ['sk-SK', 'https://acme.sk/', '<html lang>'],
      ['en-GB', 'https://acme.sk/en', 'hreflang'],
      ['de', 'https://acme.sk/de', 'switcher'],
      ['cs', 'https://acme.sk/cs', 'switcher'],
    ])
  })

  test("a product called Mac is no Macedonian: a three-letter code whose language has a two-letter one isn't BCP 47", async () => {
    const html = `<html lang="en-US"><head><link rel="alternate" hreflang="de-DE" href="/de/"></head>
      <body><nav><a href="/mac/">Mac</a><a href="/ipad/">iPad</a></nav></body></html>`
    const locales = await localesOf('https://www.apple.com/', html)
    expect(locales.map(l => l.code)).toEqual(['en-US', 'de-DE'])
    expect(['mac', 'ara', 'eng', 'mk', 'ach', 'fil', 'ast'].map(isLanguage)).toEqual([false, false, false, true, true, true, true])
  })

  test('individual languages of a macrolanguage are registry subtags: cmn, swh, zsm, arb stay languages', () => {
    expect(['cmn', 'swh', 'zsm', 'arb', 'cmn-Hans-CN', 'yue-HK'].map(isLanguage)).toEqual([true, true, true, true, true, true])
    expect(['ger', 'fre', 'slo', 'cze', 'nob'].map(isLanguage)).toEqual([false, false, false, false, false])
  })
})

test('every declared locale answers 200 in its language', async () => {
  expect(await localesReachable(good.ctx())).toEqual({ state: 'pass', evidence: 'sk /, en /en: each answers 200 in its language, with its own copy' })
})

test('a locale home that fails is named with where it was declared', async () => {
  const outcome = await localesReachable(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('en (http://localhost:')
  expect(outcome.evidence).toContain('from hreflang, switcher) answered 500')
})

test('junk: the Slovak home served again under lang="en" fails', async () => {
  const outcome = await localesReachable(clone.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('en (/en) shows the same copy as sk: not translated')
  expect(outcome.evidence).toContain('en (/en) is written in Slovak')
})

test('a single-language site is not applicable', async () => {
  expect(await localesReachable(one.ctx())).toEqual({ state: 'na', evidence: 'one language (sk, from <html lang>)' })
})

test("a language's home that redirects to another of the site's homes is reported: a redirect by the visitor's country", async () => {
  const alt = (origin: string) => `<link rel="alternate" hreflang="sk" href="${origin}/sk"><link rel="alternate" hreflang="en" href="${origin}/">`
  const geo = site({
    // the checker's location gets the Slovak home at /, as a site redirecting by country sends it
    '/': () => new Response(null, { status: 302, headers: { location: '/sk' } }),
    '/sk': origin => `<!doctype html><html lang="sk"><head>${alt(origin)}</head><body><a href="/" hreflang="en">English</a>${slovak}</body></html>`,
  })
  const outcome = await localesReachable(geo.ctx('/sk'))
  geo.server.stop(true)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('to improve: en (')
  expect(outcome.evidence).toContain("redirects to sk's home from the checker's location")
})

test('a home in a language the detector has no words for (Romanian) is not read as another', async () => {
  const romanian =
    '<h1>Închirieri auto</h1><p>Suntem o firmă de închirieri auto în București și la aeroport. Oferim mașini pentru familii și firme, pe care le puteți ridica dimineața. Prețurile sunt fără taxe ascunse și oferim reduceri pentru închirieri mai lungi.</p>'
  const alt = (origin: string) => `<link rel="alternate" hreflang="sk" href="${origin}/"><link rel="alternate" hreflang="ro" href="${origin}/ro">`
  const two = site({
    '/': origin => `<!doctype html><html lang="sk"><head>${alt(origin)}</head><body>${slovak}</body></html>`,
    '/ro': origin => `<!doctype html><html lang="ro"><head>${alt(origin)}</head><body>${romanian}</body></html>`,
  })
  const outcome = await localesReachable(two.ctx())
  two.server.stop(true)
  expect(outcome.state).toBe('pass')
})

test("a language home a firewall challenges under a 200 is couldn't measure, refused", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = site({ '/': page('sk', '<a href="/en">English</a>'), '/en': walled }, ['/'])
  try {
    expect(await localesReachable(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining('firewall answered 200') })
  } finally {
    shut.server.stop(true)
  }
})
