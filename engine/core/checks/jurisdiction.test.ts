import { afterAll, describe, expect, test } from 'bun:test'
import { detectJurisdiction, establishmentNotApplicable, nationalNotApplicable, notApplicable } from './features.ts'
import { site } from '../../sdk/testing/web.ts'
import { alias } from './expect.ts'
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
    // the language and the currency describe the audience: en-US is a CMS's default, and a site may show a checker in
    // the US its prices in USD
    ['no domain, en-US and prices in USD', 'https://example.com/', page('en-US', '10 USD'), false],
    ['an operator registered in Ireland, on a .co.uk', 'https://brand.co.uk/', page('en-GB', '£10. Brand Ltd, registered in Ireland'), false],
    ['a German imprint on a .ch', 'https://brand.ch/', page('de', 'Brand GmbH, Hauptstraße 1, D-80331 München'), false],
    ['a Slovak postcode on a .uk', 'https://brand.uk/', page('en', 'Mlynské Nivy 16, 821 09 Bratislava'), false],
    ['Northern Ireland is the UK', 'https://www.gov.uk/', page('en', 'Services in England, Wales and Northern Ireland'), true],
    ['.md is sold as a generic domain', 'https://notes.md/', page('en'), false],
    // EU addresses as their own countries write them
    ['a German street address on a .ch', 'https://brand.ch/', page('de', 'Musterstr. 1, 10115 Berlin'), false],
    ['a Viennese postcode on a .ch', 'https://brand.ch/', page('de', 'Brand GmbH, 1010 Wien'), false],
    ['an Eircode on a .co.uk', 'https://brand.co.uk/', page('en', 'Brand Ltd, Dublin 2, D02 X285'), false],
    ['"Irland" in German', 'https://brand.ch/', page('de', '80331 München, Irland'), false],
    ['"Allemagne" in French', 'https://brand.ch/', page('fr', '75001 Paris, Allemagne'), false],
    ['"Holland"', 'https://brand.uk/', page('en', 'Brand Holland BV, Amsterdam'), false],
    ['a Swiss postcode and town said to be in Switzerland', 'https://brand.ch/', page('de', 'Brand AG, 8001 Zürich, Schweiz'), true],
    // a year before a capitalised word reads as a postcode and town: it only keeps the item applying
    ['a year before a capitalised word', 'https://www.gov.uk/', page('en', 'Budget 2026 Elections'), false],
    ['a Polish postcode', 'https://brand.co.uk/', page('en', 'Brand sp. z o.o., ul. Prosta 1, 00-950 Warszawa'), false],
    ['a Portuguese postcode', 'https://brand.co.uk/', page('en', 'Brand Lda, Rua Augusta 1, 1000-001 Lisboa'), false],
    ['a Belgian postcode in the years', 'https://brand.co.uk/', page('en', 'Brand NV, Meir 1, 2000 Antwerpen'), false],
    ['a Dutch postcode', 'https://brand.co.uk/', page('en', 'Brand BV, Grote Markt 1, 2011 RD Haarlem'), false],
    ['a German address before a UK one, across a bar', 'https://brand.co.uk/', page('en', 'Brand GmbH, 10115 Berlin | Brand Ltd, London, UK'), false],
    ['a German address before a UK company', 'https://brand.co.uk/', page('en', 'Brand GmbH, 10115 Berlin, Brand Ltd London UK'), false],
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
  // each fixture is served as the production host it stands for, so its domain counts
  const served = (host: string, routes: Parameters<typeof site>[0]) => {
    const fixture = site(routes)
    const unalias = alias(`https://${host}/`, fixture.url)
    return { url: `https://${host}/`, stop: () => (unalias(), fixture.server.stop(true)) }
  }
  const legal = (text: string) => page('en-GB', `<p>${'A legal notice of this site, kept up to date for its visitors. '.repeat(4)}${text}</p>`)
  // positive evidence: the imprint places the operator in the United Kingdom
  const uk = served('shop.example.co.uk', {
    '/': page('en-GB', '<a href="/legal">Legal</a> £10'),
    '/legal': legal('Example Ltd, 70 Whitehall, London SW1A 2AS, United Kingdom'),
  })
  // no positive evidence: an app shell, no legal link at all, an address that can't be placed
  const spa = served('app.example7.co.uk', { '/': page('en-GB', '<div id="root"></div>') })
  const unlinked = served('shop.example8.co.uk', { '/': page('en-GB', '<h1>Shop</h1><p>Prices in £, delivered across the country.</p>') })
  const unplaced = served('shop.example9.co.uk', { '/': page('en-GB', '<a href="/legal">Legal</a>'), '/legal': legal('Example Ltd, High Street') })
  const irish = served('shop.example2.co.uk', { '/': page('en-GB', '<a href="/legal">Legal</a> £10'), '/legal': legal('Example Ltd, registered in Ireland') })
  const us = served('shop.example.com', { '/': page('en-US', 'Price 10 USD') })
  const inside = served('shop.example.sk', { '/': page('sk', 'Cena 12,90 €') })
  const filler = 'A page of text long enough to read, about the shop and the people who run it, written for its customers. '.repeat(3)
  // fail closed: a legal page that refuses the checker, or shows nothing, might name an EU country
  const refused = served('shop.example3.co.uk', {
    '/': page('en-GB', '<a href="/legal">Legal notice</a>'),
    '/legal': () => new Response('no', { status: 403 }),
  })
  const empty = served('shop.example4.co.uk', { '/': page('en-GB', '<a href="/legal">Legal notice</a>'), '/legal': page('en', '<div id="app"></div>') })
  // header links before the imprint: the imprint is read first
  const header = served('shop.example5.co.uk', {
    '/': page(
      'en-GB',
      '<a href="/about">About us</a><a href="/contact">Contact</a><a href="/company">About the company</a><a href="/team">About our team</a><a href="/impressum">Impressum</a>',
    ),
    '/about': legal(`${filler} Brand Ltd, 1 High St, London EC1A 1BB, United Kingdom`),
    '/contact': legal(`${filler} Brand Ltd, 1 High St, London EC1A 1BB, United Kingdom`),
    '/company': legal(`${filler} Brand Ltd, 1 High St, London EC1A 1BB, United Kingdom`),
    '/team': legal(`${filler} Brand Ltd, 1 High St, London EC1A 1BB, United Kingdom`),
    '/impressum': legal(`${filler} Brand GmbH, Musterstr. 1, 10115 Berlin`),
  })
  // www. and the apex are one site
  const apex = served('example6.co.uk', { '/legal': legal(`${filler} Example Ltd, registered in Ireland`) })
  const www = served('www.example6.co.uk', { '/': page('en-GB', '<a href="https://example6.co.uk/legal">Legal</a>') })
  // a group's imprint on another host
  const group = served('brand-group.de', { '/impressum': legal(`${filler} Brand Group GmbH, Musterstr. 1, 10115 Berlin`) })
  const brand = served('brand.ch', { '/': page('de', '<a href="https://brand-group.de/impressum">Impressum</a>') })
  afterAll(() => [uk, spa, unlinked, unplaced, irish, us, inside, refused, empty, header, apex, www, group, brand].forEach(fixture => fixture.stop()))
  const assetOf = (fixture: { url: string }) => ({ id: 'site', kind: 'website', url: fixture.url }) as Asset
  const company = { jurisdictions: ['eu' as const], jurisdiction_by: 'establishment' as const }

  test('is not applicable on the scan of a site outside the EU and the EEA beyond doubt, and says why', async () => {
    expect(await establishmentNotApplicable(company, assetOf(uk))).toEqual({
      state: 'na',
      reason: 'jurisdiction',
      evidence:
        'not applicable: the law binds operators established in the EU or the EEA, and the site is outside them (outside the EU (gb): .uk domain, language en-GB; /legal gives "70 Whitehall, London SW1A 2AS, United Kingdom")',
    })
  })

  test('applies without positive evidence: an app shell, no legal page linked, or an address that names no country', async () => {
    for (const fixture of [spa, unlinked, unplaced])
      expect([fixture.url, await establishmentNotApplicable(company, assetOf(fixture))]).toEqual([fixture.url, undefined])
  })

  test("applies when a legal page can't be read or shows nothing, ranks the imprint first, and follows it across www. and to a group's host", async () => {
    for (const fixture of [refused, empty, header, www, brand])
      expect([fixture.url, await establishmentNotApplicable(company, assetOf(fixture))]).toEqual([fixture.url, undefined])
  })

  test('applies when its legal page names an EU country, where unsure (R12), in the EU, and when it binds by audience', async () => {
    expect(await establishmentNotApplicable(company, assetOf(irish))).toBeUndefined()
    // en-US and prices in USD say who the site serves, never where its operator is
    expect(await establishmentNotApplicable(company, assetOf(us))).toBeUndefined()
    expect(await establishmentNotApplicable(company, assetOf(inside))).toBeUndefined()
    expect(await establishmentNotApplicable({ jurisdictions: ['eu'] }, assetOf(uk))).toBeUndefined()
    expect(await establishmentNotApplicable({ jurisdictions: ['eu'], jurisdiction_by: 'audience' }, assetOf(uk))).toBeUndefined()
  })
})
