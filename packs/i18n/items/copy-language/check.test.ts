import { expect, test } from 'bun:test'
import { localesOf } from '../../locales.ts'
import { mismatchesOf, samplesOf } from './check.ts'

// The AI's answer is not tested here (it needs `claude`); which pages it reads per language is.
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
