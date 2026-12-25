import { afterAll, describe, expect, test } from 'bun:test'
import { linksOf } from 'just-standards/sdk/links'
import { html, site } from 'just-standards/sdk/testing/web'
import withdrawalFunction from './items/withdrawal-function/check.ts'
import statement from './items/accessibility-statement/check.ts'
import terms from './items/terms/check.ts'
import { businessOnly, salesSign } from './sells.ts'

const HOME = 'https://www.acme-watch.eu/'
const sign = async (body: string, head = '') => {
  const page = html(`<title>Acme</title>${head}`, body)
  return salesSign(page, await linksOf(page, HOME), HOME)
}
const row = (...cells: string[]) =>
  `<tr><th scope="row">${cells[0]}</th>${cells
    .slice(1)
    .map(cell => `<td>${cell}</td>`)
    .join('')}</tr>`
const table = (heads: string[], ...rows: string[]) =>
  `<table><thead><tr>${heads.map(head => `<th scope="col">${head}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`

describe('what a comparison table says of another company is not this site’s offer', () => {
  const little = row('Little Warden', 'Alerts when tags change. Price: £34.99 to £179.99 a month', '<a href="https://littlewarden.com/pricing">Pricing</a>')

  test('a row headed by a company and linking its site: neither its price nor its price list', async () => {
    expect(await sign(table(['Tool', 'What it does well', 'Source'], little))).toBeUndefined()
  })

  test('columns headed by companies, this site among them, by its domain or its og:site_name', async () => {
    const body = (us: string) => table(['', us, 'PageSpeed'], row('Price', 'Free', '$ 20 a month'), row('Pages', 'All', 'One'))
    expect(await sign(body('Acme Watch'))).toBeUndefined()
    expect(await sign(body('Watcher'), '<meta property="og:site_name" content="Watcher">')).toBeUndefined()
    // without this site's name in it, the table is not known to be about others
    expect(await sign(body('Basic'))).toContain('the price')
  })

  test('this site’s own price still counts: in its own line of the table, beside the table, and in a table of its plans', async () => {
    expect(await sign(table(['', 'Acme Watch', 'PageSpeed'], row('Price', '9 € a month', '$20 a month')))).toBe('the price "9 €"')
    expect(await sign(`${table(['Tool', 'What', 'Source'], little)}<p>Watch a site for 9 € a month.</p>`)).toBe('the price "9 €"')
    expect(await sign(table(['', 'Acme Watch Basic', 'Acme Watch Pro'], row('Price', '9 €', '29 €')))).toBe('the price "9 €"')
  })

  test('a shop’s table of goods is its own, a link to the maker’s site or not', async () => {
    const drill = (link: string) => table(['Goods', 'Price', 'More'], row('Bosch', '99 €', `<a href="https://www.bosch.com/x">Data sheet</a> ${link}`))
    expect(await sign(drill('<a href="/p/drill">Detail</a>'))).toBe('the price "99 €"')
    expect(await sign(table(['Goods', 'Price', 'More'], row('Bosch PSB', '99 €', '<a href="https://www.bosch.com/x">Data sheet</a>')))).toBe('the price "99 €"')
  })

  test('a comparison inside a layout table keeps the rest of the page', async () => {
    const inner = table(['Tool', 'What', 'Source'], little)
    expect(await sign(`<table><tr><td>${inner}</td><td>Our watch: 9 €</td></tr></table>`)).toBe('the price "9 €"')
  })
})

test('an offer that costs nothing is no sale; one with a price, or that names none, is', async () => {
  const offer = (node: object) => sign('Hello', `<script type="application/ld+json">${JSON.stringify(node)}</script>`)
  expect(await offer({ '@type': 'WebApplication', name: 'Scan', offers: { '@type': 'Offer', price: 0, priceCurrency: 'EUR' } })).toBeUndefined()
  expect(await offer({ '@type': 'Product', name: 'Scan', offers: [{ '@type': 'Offer', price: '0.00' }] })).toBeUndefined()
  expect(
    await offer({
      '@type': 'Product',
      name: 'Plan',
      offers: [
        { '@type': 'Offer', price: 0 },
        { '@type': 'Offer', price: '9' },
      ],
    }),
  ).toBeDefined()
  expect(await offer({ '@type': 'AggregateOffer', lowPrice: 0, highPrice: 49 })).toBeDefined()
  expect(await offer({ '@type': 'Product', name: 'Shoes' })).toBeDefined()
})

test('a sentence that says the whole offer is for businesses only, in four languages', () => {
  for (const said of [
    'The signed-in app and the paid plans are for businesses only, such as studios and product teams.',
    'We sell exclusively to business customers.',
    'Unser Angebot richtet sich ausschließlich an Unternehmer im Sinne des § 14 BGB.',
    'Diese AGB gelten nur gegenüber Unternehmern.',
    'Aplikácia a platené plány sú len pre podnikateľov.',
    'Naše služby jsou určeny pouze pro podnikatele.',
  ])
    expect(businessOnly(`Welcome. ${said} Bye.`)).toBe(said)
})

test('one thing for businesses, or a consumer’s right to withdraw beside it, says nothing of the kind', () => {
  for (const text of [
    'Plans for businesses of every size.',
    'Discount on all products: for business customers only.',
    'Lieferung unserer Produkte auf Rechnung nur für Geschäftskunden.',
    'Dieser Absatz der AGB gilt nur gegenüber Unternehmern.',
    'Our wholesale shop is for businesses only. You have the right to withdraw from this contract within 14 days.',
    'Diese AGB gelten nur gegenüber Unternehmern. Sie haben das Recht, binnen vierzehn Tagen diesen Vertrag zu widerrufen.',
    'Tovar predávame len firmám. Spotrebiteľ má právo do 14 dní odstúpiť od zmluvy.',
  ])
    expect(businessOnly(text)).toBeUndefined()
})

describe('a site that sells to businesses only', () => {
  const servers: ReturnType<typeof site>[] = []
  afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))
  const serve = (said: string, links = '') => {
    const long = Array.from({ length: 40 }, () => 'The price is due in advance and we keep the service running.').join(' ')
    const fixture = site(
      {
        '/': html('<title>Acme</title>', `<main>Watch your site for 9 € a month</main><footer><a href="/terms">Terms</a>${links}</footer>`, 'en'),
        '/terms': html('<title>Terms</title>', `<h1>Terms</h1><p>${said}</p><p>${long}</p>`, 'en'),
      },
      ['/'],
    )
    servers.push(fixture)
    return fixture.ctx()
  }
  const ONLY = 'The paid plans are for businesses only.'

  test('owes no withdrawal function and no accessibility statement, and its terms needn’t speak of a consumer’s rights', async () => {
    const ctx = serve(ONLY)
    expect(await withdrawalFunction(ctx)).toEqual({
      state: 'na',
      evidence: expect.stringMatching(/to businesses only \(".*The paid plans are for businesses only\."\)/),
    })
    expect(await statement(ctx)).toEqual({ state: 'na', evidence: expect.stringContaining('to businesses only') })
    expect(await terms(ctx)).toEqual({ state: 'pass', evidence: expect.stringContaining('to businesses only') })
  })

  test('junk: a shop that doesn’t say so, or links a consumer’s returns, is asked for all three as before', async () => {
    for (const ctx of [serve('Welcome to our plans.'), serve(ONLY, '<a href="/returns">Returns</a>')]) {
      expect(await withdrawalFunction(ctx)).toMatchObject({ state: 'fail' })
      expect(await statement(ctx)).toMatchObject({ state: 'fail' })
      expect(await terms(ctx)).toMatchObject({ state: 'fail' })
    }
  })
})
