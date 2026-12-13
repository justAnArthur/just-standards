import { expect, test } from 'bun:test'
import {
  cfDecode,
  companyIds,
  emailsOf,
  legalNames,
  names,
  publicBody,
  readLanguage,
  rendersInBrowser,
  validCvr,
  validIco,
  validVat,
  vatCandidate,
} from './legal.ts'

test('IČO, CVR and VAT numbers by their format and check digits', () => {
  expect(['31322832', '35 763 469', '00151742'].map(validIco)).toEqual([true, true, true])
  expect(['12345678', '3132283', '31322833'].map(validIco)).toEqual([false, false, false])
  expect([validCvr('10150817'), validCvr('10150818')]).toEqual([true, false])
  expect(['SK2020317068', 'SK 2020 317 068', 'DE123456789', 'ATU12345678', 'NL123456789B01'].map(validVat)).toEqual([true, true, true, true, true])
  expect(['SK1234567890', 'SK202031706', 'DE12345678', 'XX123456789'].map(validVat)).toEqual([false, false, false, false])
  expect(['GB123456789', 'CHE-123.456.789 MWST', 'NO123456789MVA'].map(validVat)).toEqual([true, true, true])
  expect(['AND', 'AT20', 'and123456789', 'GB 123 456 789'].map(vatCandidate)).toEqual([undefined, undefined, undefined, 'GB123456789'])
})

test('company names with their legal form, and naming one without its leading words', () => {
  expect(legalNames('Prevádzkovateľ: AVIS Budget Slovakia, s.r.o., Hlavná 1. Partner: Visa Europe Ltd.')).toEqual([
    'AVIS Budget Slovakia s.r.o.',
    'Visa Europe Ltd.',
  ])
  expect(names('Prevádzkovateľom je spoločnosť Budget Slovakia s. r. o.', ['Kontakt AVIS Budget Slovakia s.r.o.'])).toBe('Budget Slovakia s.r.o.')
  expect(names('Acme a.s. is someone else', ['Acme s.r.o.'])).toBeUndefined()
})

test("emailsOf reads an address as written, in a mailto: link, in brackets, and behind Cloudflare's e-mail protection", () => {
  const key = 0x5a
  const hex = [key, ...[...'office@acme.sk'].map(char => char.charCodeAt(0) ^ key)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  expect(cfDecode(hex)).toBe('office@acme.sk')
  expect(cfDecode('00')).toBeUndefined()
  expect(
    emailsOf(
      'Write to hello@acme.de or info (at) acme (dot) de.',
      `<a href="mailto:sales@acme.de?subject=Hi">Sales</a><span data-cfemail="${hex}">[email protected]</span>`,
    ),
  ).toEqual(['hello@acme.de', 'sales@acme.de', 'info (at) acme (dot) de', 'office@acme.sk'])
  expect(emailsOf('Price 29 € at our shop', '<p>no address</p>')).toEqual([])
})

test('readLanguage trusts <html lang> unless the page is plainly in the language its links expect, and rendersInBrowser tells an app shell', async () => {
  const slovak =
    'Ochrana osobných údajov. Spracúvame údaje, ktoré nám poskytnete pri objednávke, a sú potrebné na doručenie. Ako prevádzkovateľ sme povinní ich chrániť a nie je možné ich poskytnúť tretím stranám bez vášho súhlasu. Máme tiež právo uchovávať ich, kým to vyžaduje zákon, a vy môžete žiadať ich výmaz alebo opravu.'
  expect(readLanguage('<html lang="en">', slovak, 'sk')).toBe('sk')
  expect(readLanguage('<html lang="en">', slovak)).toBe('en')
  expect(readLanguage('<html lang="sk">', slovak, 'de')).toBe('sk')
  // an English page that links a Slovak policy stays English
  expect(
    readLanguage('<html lang="en">', 'Our shop sells the best books in the country, and you can order them online with free delivery from us.', 'sk'),
  ).toBe('en')
  expect(await rendersInBrowser('<html><body><div id="root"></div><script src="/app.js"></script></body></html>')).toBe(true)
  expect(await rendersInBrowser('<html><body><a href="/impressum">Impressum</a></body></html>')).toBe(false)
})

// as the real sites of the 2026-12-13 scans write them (sygic.com, manufaktura.cz, plausible.io, bergfex.at, lemonde.fr)
test('register numbers under the labels real imprints use, and a Czech IČO grouped 3-2-3', () => {
  const ids = (text: string) => companyIds(text).map(id => `${id.label} ${id.number}`)
  expect(ids('Registered in the Commercial Register of the City Court Bratislava III Company ID: 35 892 030 VAT ID: SK2021849005')).toEqual([
    'Company ID 35 892 030',
  ])
  expect(ids('MANUFAKTURA s.r.o., Melantrichova 970/17 IČO: 031 27 371 DIČ: CZ03127371')).toEqual(['IČO 031 27 371'])
  expect(ids('Plausible Insights OÜ Registration number: 14709274 VAT number: EE102324299')).toEqual(['Registration number 14709274'])
  expect(ids('Registry code 14532901. Business ID 1234567-8. Registered number 01234567.')).toEqual([
    'Registry code 14532901',
    'Business ID 1234567-8',
    'Registered number 01234567',
  ])
  // junk: numbers an order, a ticket or an event gives, under labels that are not a company's or a register's
  for (const other of [
    'Order ID No. 12345678',
    'Customer ID no 12345678',
    'Ticket ID No 12345678',
    'registration code 482913',
    'Registration ID: 48291312 for the event',
    'company ID 35892030',
  ])
    expect([other, ids(other)]).toEqual([other, []])
  // a label in capitals or Title Case is still a company's; a registration number of an order never is
  expect(ids('COMPANY ID: 35892030. Company Registration ID 1234567. FIRMENBUCHNUMMER: 293157p')).toEqual([
    'COMPANY ID 35892030',
    'Company Registration ID 1234567',
    'FIRMENBUCH 293157p',
  ])
  for (const order of ['Registration number: 12345678 of your order', 'Your registration number 12345678', 'IČO 31 322 832 of your order'])
    expect([order, ids(order)]).toEqual([order, []])
  expect(ids('UID-Nummer: ATU63421700 Firmenbuchnummer: 293157p Firmenbuchgericht: Graz; FN 293157 p')).toEqual(['Firmenbuch 293157p', 'FN 293157 p'])
  expect(ids('Immatriculée au RCS de Paris sous le n ° 433 891 850 Dont le siège')).toEqual(['RCS 433 891 850'])
  // unchanged: an IČO in threes, and one glued to the next label
  expect(ids('IČO: 31 322 832, IČO 52910822DIČ')).toEqual(['IČO 31 322 832', 'IČO 52910822'])
})

test("a name in lower case counts before its legal form only when it is the site's own, and French and Spanish forms are spelled out", () => {
  expect(legalNames('Impressum bergfex GmbH Neupauerweg 30a', ['bergfex'])).toEqual(['bergfex GmbH'])
  expect(legalNames('teenage engineering AB, Stockholm', ['teenage'])).toEqual(['teenage engineering AB'])
  // junk: prose before a form, and the brand's name in lower case without being told it is the brand
  expect(legalNames('Verträge mit der GmbH', ['bergfex'])).toEqual([])
  expect(legalNames('Impressum bergfex GmbH')).toEqual([])
  // the name starts at the brand: the prose before it is not part of it
  expect(legalNames('Verträge mit der bergfex GmbH', ['bergfex'])).toEqual(['bergfex GmbH'])
  // a host's generic label is no brand: shop.example.sk does not make "the shop s.r.o." a name
  expect(legalNames('payments to the shop s.r.o. are final', ['shop', 'example'])).toEqual([])
  expect(legalNames('Editeur SOCIÉTE ÉDITRICE DU MONDE Société anonyme à directoire')).toEqual(['Editeur SOCIÉTE ÉDITRICE DU MONDE Société anonyme'])
  expect(legalNames('Corporación RTVE, Sociedad Anónima')).toEqual(['Corporación RTVE Sociedad Anónima'])
})

test("publicBody tells a government domain or the page's own GovernmentOrganization JSON-LD, never one it only names", async () => {
  const page = (ld = '') => `<html><head>${ld}</head><body>Hello</body></html>`
  const ld = (data: object) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
  for (const url of ['https://www.gov.uk/', 'https://www.vlada.gov.sk/', 'https://www.oesterreich.gv.at/', 'https://www.admin.ch/de', 'https://www.usa.gov/'])
    expect([url, await publicBody(url, page())]).toEqual([url, expect.stringContaining('is a government domain')])
  expect(await publicBody('https://www.rijksoverheid.nl/', page(ld({ '@type': 'GovernmentOrganization', name: 'Rijksoverheid' })))).toBe(
    'its JSON-LD declares a GovernmentOrganization (Rijksoverheid)',
  )
  // junk: a company's domain that merely contains "gov", a company whose JSON-LD names a ministry it worked for
  expect(await publicBody('https://govtech-solutions.sk/', page())).toBeUndefined()
  expect(await publicBody('https://admin.sk/', page())).toBeUndefined()
  // junk: ordinary registrations on ccTLDs without government zones, and subdomains of them
  for (const url of ['https://shop.govt.sk/', 'https://x.gov.de/', 'https://gob.cz/', 'https://app.gov.io/', 'https://gouv.nl/', 'https://x.gov.eu/'])
    expect([url, await publicBody(url, page())]).toEqual([url, undefined])
  // junk: a company whose @graph lists a ministry by @id, as a funder; its WebSite's publisher is the company
  const graph = ld({
    '@graph': [
      { '@type': 'WebSite', '@id': '#site', publisher: { '@id': '#acme' } },
      { '@type': 'Organization', '@id': '#acme', name: 'Acme s.r.o.', funder: { '@id': '#ministry' } },
      { '@type': 'GovernmentOrganization', '@id': '#ministry', name: 'Ministry of Economy' },
    ],
  })
  expect(await publicBody('https://acme.sk/', page(graph))).toBeUndefined()
  // the same, with the ministry as the WebSite's publisher by @id, as rijksoverheid.nl writes it
  const ministry = ld({
    '@graph': [
      { '@type': 'WebSite', '@id': '#site', publisher: { '@id': '#org' } },
      { '@type': 'GovernmentOrganization', '@id': '#org', name: 'Ministerie van Algemene Zaken' },
    ],
  })
  expect(await publicBody('https://www.rijksoverheid.nl/', page(ministry))).toBe(
    'its JSON-LD declares a GovernmentOrganization (Ministerie van Algemene Zaken)',
  )
  const partner = ld({ '@type': 'Organization', name: 'Acme s.r.o.', funder: { '@type': 'GovernmentOrganization', name: 'Ministry' } })
  expect(await publicBody('https://acme.sk/', page(partner))).toBeUndefined()
  // junk: a page about a town, published by an agency: who runs it is the publisher, never what the page is about
  const about = ld({
    '@type': 'WebPage',
    publisher: { '@type': 'Organization', name: 'Agency s.r.o.' },
    about: { '@type': 'GovernmentOrganization', name: 'Mesto X' },
    mainEntity: { '@type': 'GovernmentOrganization', name: 'Mesto X' },
  })
  expect(await publicBody('https://mesto-x-turizmus.sk/', page(about))).toBeUndefined()
  // junk: two top-level blocks that disagree, a company and a ministry: undecided, so not a public body
  const company = ld({ '@type': 'Organization', name: 'Acme s.r.o.' })
  const ministry2 = ld({ '@type': 'GovernmentOrganization', name: 'Ministry of Economy' })
  expect(await publicBody('https://acme.sk/', page(company + ministry2))).toBeUndefined()
  // gov.lt is not a listed zone
  expect(await publicBody('https://x.gov.lt/', page())).toBeUndefined()
})
