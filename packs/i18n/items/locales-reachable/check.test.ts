import { afterAll, describe, expect, test } from 'bun:test'
import { site } from 'just-standards/sdk/testing/web'
import { bilingual, monolingual } from '../../fixture.ts'
import { localesOf } from '../../locales.ts'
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
