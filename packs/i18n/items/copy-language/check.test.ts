import { afterAll, expect, test } from 'bun:test'
import { bilingual, monolingual } from '../../fixture.ts'
import { fakeJudge } from 'just-standards/sdk/testing/judge'
import { localesOf } from '../../locales.ts'
import copyLanguage, { mismatchesOf, reasonAmong, samplesOf } from './check.ts'

// Which pages the AI reads per language is tested here; its verdict is a stand-in judge's (fakeJudge).
test('each language gets its home and a crawled page in that language', async () => {
  const locales = await localesOf('https://acme.sk/', '<html lang="sk"><head><link rel="alternate" hreflang="en" href="https://acme.sk/en"></head></html>')
  const page = (url: string, lang: string) => ({ url, final: url, html: `<html lang="${lang}"><body>x</body></html>` })
  const pages = [
    page('https://acme.sk/', 'sk'),
    page('https://acme.sk/en', 'en'),
    page('https://acme.sk/flotila', 'sk'),
    page('https://acme.sk/en/fleet', 'en-GB'),
    page('https://acme.sk/kontakt', 'sk'),
  ]
  expect((await samplesOf(locales, pages)).map(sample => sample.pages)).toEqual([
    ['https://acme.sk/', 'https://acme.sk/flotila'],
    ['https://acme.sk/en', 'https://acme.sk/en/fleet'],
  ])
})

test('junk: an English page left in Slovak is found on the whole crawl, before any AI', async () => {
  const locales = await localesOf('https://acme.sk/', '<html lang="sk"><head><link rel="alternate" hreflang="en" href="https://acme.sk/en"></head></html>')
  const slovak =
    'Sme požičovňa áut v Bratislave a na letisku. Ponúkame autá pre rodiny aj firmy, ktoré sa dajú vyzdvihnúť už ráno. Ceny sú bez skrytých poplatkov a pri dlhšom prenájme máme zľavy.'
  const english =
    'We are a car rental in Bratislava and at the airport. We offer cars for families and for companies, and you can pick up your car in the morning with no hidden fees.'
  const page = (url: string, lang: string, text: string) => ({ url, html: `<html lang="${lang}"><body><p>${text}</p></body></html>` })
  expect(
    await mismatchesOf(locales, [
      page('https://acme.sk/', 'sk', slovak),
      page('https://acme.sk/en', 'en', english),
      page('https://acme.sk/en/fleet', 'en', slovak),
    ]),
  ).toEqual(['/en/fleet: <html lang="en">, but the copy is in Slovak'])
})

const good = bilingual(true)
const single = monolingual()
afterAll(() => [good, single].forEach(s => s.server.stop(true)))

test('every language the judge reads as written in it passes', async () => {
  const judge = await fakeJudge(
    { when: 'Slovak (sk)', state: 'pass', evidence: 'The copy is Slovak with its diacritics.', quote: 'Požičovňa áut' },
    { state: 'pass', evidence: 'The copy is English.', quote: 'Car rental' },
  )
  try {
    const outcome = await copyLanguage(good.ctx('/', { dir: import.meta.dir, cost: 'model' }))
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('sk: ')
    expect(outcome.evidence).toContain('en: ')
  } finally {
    await judge.done()
  }
})

test('a site in one language is not applicable', async () => {
  expect((await copyLanguage(single.ctx('/', { dir: import.meta.dir, cost: 'model' }))).state).toBe('na')
})

test('a pause for the budget doesn’t hide why another language couldn’t be read', () => {
  const among = (...reasons: Parameters<typeof reasonAmong>[0][number]['reason'][]) => reasonAmong(reasons.map(reason => ({ reason })))
  expect(among('budget', 'budget')).toBe('budget')
  expect(among('budget', 'refused')).toBe('refused')
  expect(among('refused', 'unavailable')).toBeUndefined()
  expect(among('budget', undefined)).toBeUndefined()
})
