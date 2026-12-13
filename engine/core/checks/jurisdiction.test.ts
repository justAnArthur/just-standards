import { afterAll, describe, expect, test } from 'bun:test'
import { detectJurisdiction, establishmentNotApplicable, nationalNotApplicable, notApplicable } from './features.ts'
import { site } from '../../sdk/testing/web.ts'
import type { Asset } from '../workspace/index.ts'

const page = (lang: string, body = '', head = '') => `<!doctype html><html lang="${lang}"><head>${head}</head><body>${body}</body></html>`
const ld = (data: object) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`

describe('detectJurisdiction', () => {
  test.each([
    // [url, html, eu, country, imprint]
    ['https://shop.sk/', page('sk', 'Cena 12,90 €'), 'yes', 'sk', undefined],
    ['https://firma.cz/', page('cs', 'Cena 300 Kč, CZK 300'), 'yes', 'cz', undefined],
    ['https://example.de/', page('de', 'Preis 10 €'), 'yes', undefined, undefined],
    ['https://example.at/', page('de-AT', 'Preis 10 €'), 'yes', 'at', undefined],
    ['https://example.com/', page('en', 'Price $10'), 'unclear', undefined, undefined],
    ['https://example.com/', page('en-US', '10 USD'), 'no', undefined, undefined],
    ['https://example.eu/', page('en'), 'yes', undefined, undefined],
    [
      'https://example.com/',
      page('en', '', ld({ '@type': 'Organization', address: { '@type': 'PostalAddress', addressCountry: 'SK' } })),
      'yes',
      undefined,
      'sk',
    ],
    ['https://example.com/', page('en', '', ld({ '@type': 'Organization', address: { addressCountry: 'Deutschland' } })), 'yes', undefined, 'de'],
    ['https://example.co.uk/', page('en-GB', '£10, 10 GBP'), 'no', 'gb', undefined],
    ['https://shop.sk/', page('en', '', ld({ '@type': 'Product', offers: { priceCurrency: 'EUR' } })), 'yes', undefined, undefined],
  ])('%s %#', async (url, html, eu, country, imprint) => {
    const found = await detectJurisdiction(url, html)
    expect(found.eu).toBe(eu as 'yes' | 'no' | 'unclear')
    expect(found.country).toBe(country as never)
    expect(found.imprint).toBe(imprint as never)
  })

  test.each([
    ['one euro sign alone is weak', 'https://example.com/', page('en', '12 €'), false],
    ['a national domain and its language', 'https://shop.sk/', page('sk'), true],
    ['an EU domain and the euro', 'https://example.de/', page('en', 'Preis 10 €'), true],
    ['an EU imprint alone', 'https://example.com/', page('en', '', ld({ '@type': 'Organization', address: { addressCountry: 'AT' } })), true],
    ['EU and non-EU signals mixed', 'https://example.de/', page('en', '10 € or 12 USD'), false],
    ['nothing at all', 'https://example.com/', page('en'), false],
  ])('confidence: %s', async (_, url, html, confident) => {
    expect((await detectJurisdiction(url, html)).confident).toBe(confident)
  })

  test.each([
    // as the real scans of 2026-12-13 saw them
    ['a UK government domain', 'https://www.gov.uk/', page('en'), true],
    ['a Swiss domain in German', 'https://www.admin.ch/de', page('de'), true],
    ["another country's domain no item names", 'https://www.digital.go.jp/', page('ja'), true],
    ['two kinds of signal outside, no domain', 'https://example.com/', page('en-US', '10 USD'), true],
    ['one weak signal: en-US alone', 'https://example.com/', page('en-US'), false],
    ['a generic ccTLD (.io) says nothing', 'https://plausible.io/', page('en'), false],
    ['nor does .im, sold as "instant messaging" (toss.im is Korean)', 'https://toss.im/', page('ko'), false],
    ['nothing at all (canva.com)', 'https://www.canva.com/', page('en'), false],
    ['an EEA state is inside the single market', 'https://example.no/', page('nb', '100 NOK'), false],
    ['an EU signal rules it out', 'https://example.co.uk/', page('en-GB', '12 €'), false],
    ['an EU imprint rules it out', 'https://example.ch/', page('de', '', ld({ '@type': 'Organization', address: { addressCountry: 'AT' } })), false],
    [
      'the imprint never counts towards it (O7)',
      'https://example.com/',
      page('en-US', '', ld({ '@type': 'Organization', address: { addressCountry: 'US' } })),
      false,
    ],
  ])('outside the EU and the EEA beyond doubt: %s', async (_, url, html, outside) => {
    expect((await detectJurisdiction(url, html)).outside).toBe(outside)
  })

  test("another country's domain is a signal outside the EU, named in the evidence", async () => {
    const found = await detectJurisdiction('https://www.digital.go.jp/', page('ja'))
    expect([found.eu, found.country, found.evidence]).toEqual(['no', undefined, 'outside the EU: .jp domain'])
  })

  test('says what it was detected from', async () => {
    const found = await detectJurisdiction('https://shop.sk/', page('sk', 'Cena 12,90 €'))
    expect(found.evidence).toBe('in the EU (sk): .sk domain, language sk, prices in EUR')
    expect(found.signals.map(signal => signal.signal)).toEqual(['tld', 'language', 'currency'])
  })

  test('with nothing to go by, says the jurisdiction is unclear', async () => {
    const found = await detectJurisdiction('https://example.com/', '<!doctype html><html><body>Hello</body></html>')
    expect(found.eu).toBe('unclear')
    expect(found.evidence).toStartWith('jurisdiction unclear:')
  })

  test('the imprint never makes the country confident: a national item may be about the imprint (O7)', async () => {
    const found = await detectJurisdiction('https://example.com/', page('sk', '', ld({ '@type': 'Organization', address: { addressCountry: 'SK' } })))
    expect(found.country).toBeUndefined()
    expect(found.imprint).toBe('sk')
  })
})

describe('which items apply', () => {
  const { server, url } = site({ '/': page('sk', 'Cena 12,90 €') })
  afterAll(() => server.stop(true))
  const asset = { id: 'site', kind: 'website', url } as Asset

  test('an EU-wide item applies on the scan', async () => {
    expect(await nationalNotApplicable({ jurisdictions: ['eu', 'sk'] }, asset)).toBeUndefined()
    expect(await nationalNotApplicable({ jurisdictions: ['eu'] }, asset)).toBeUndefined()
  })

  test('an item with no jurisdictions applies everywhere', async () => {
    expect(await nationalNotApplicable({}, asset)).toBeUndefined()
  })

  test("outside the scan, a national item a business adopted is checked: notApplicable doesn't gate it", async () => {
    expect(await notApplicable({ jurisdictions: ['sk'] } as never, asset)).toBeUndefined()
  })

  test('a national item is not checked yet, and says why: not a plain na', async () => {
    const outcome = await nationalNotApplicable({ jurisdictions: ['sk'] }, asset)
    expect(outcome?.state).toBe('na')
    expect(outcome?.reason).toBe('jurisdiction')
    // localhost has no ccTLD: the language alone isn't a confident detection
    expect(outcome?.evidence).toBe('not checked: jurisdiction unclear for sk law (in the EU: language sk, prices in EUR)')
  })
})

describe('an item whose law binds only operators established in the EU', () => {
  // localhost has no domain to go by: the language and the currency are two kinds of signal
  const outside = site({ '/': page('en-US', 'Price 10 USD') })
  const unclear = site({ '/': page('en', 'Hello') })
  const inside = site({ '/': page('sk', 'Cena 12,90 €') })
  afterAll(() => [outside, unclear, inside].forEach(fixture => fixture.server.stop(true)))
  const assetOf = (fixture: ReturnType<typeof site>) => ({ id: 'site', kind: 'website', url: fixture.url }) as Asset
  const company = { jurisdictions: ['eu' as const], jurisdiction_by: 'establishment' as const }

  test('is not applicable on the scan of a site outside the EU and the EEA beyond doubt, and says why', async () => {
    const outcome = await establishmentNotApplicable(company, assetOf(outside))
    expect(outcome).toEqual({
      state: 'na',
      reason: 'jurisdiction',
      evidence:
        'not applicable: the law binds operators established in the EU or the EEA, and the site is outside them (outside the EU: language en-US, prices in USD)',
    })
  })

  test('applies where unsure (R12) or in the EU, and an item that binds by audience applies everywhere', async () => {
    expect(await establishmentNotApplicable(company, assetOf(unclear))).toBeUndefined()
    expect(await establishmentNotApplicable(company, assetOf(inside))).toBeUndefined()
    expect(await establishmentNotApplicable({ jurisdictions: ['eu'] }, assetOf(outside))).toBeUndefined()
    expect(await establishmentNotApplicable({ jurisdictions: ['eu'], jurisdiction_by: 'audience' }, assetOf(outside))).toBeUndefined()
  })
})
