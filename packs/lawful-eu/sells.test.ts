import { afterAll, describe, expect, test } from 'bun:test'
import { linksOf } from 'just-standards/sdk/links'
import { html, site } from 'just-standards/sdk/testing/web'
import withdrawalFunction from './items/withdrawal-function/check.ts'
import statement from './items/accessibility-statement/check.ts'
import terms from './items/terms/check.ts'
import { businessesOnly, speaksToConsumers } from './businesses-only.ts'
import { salesSign } from './sells.ts'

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
  const OH = row('Oh Dear', 'Uptime and links', '<a href="https://ohdear.app/pricing">ohdear.app/pricing</a>')
  const LITTLE = row('Little Warden (UK)', 'Alerts. Price: £34.99 to £179.99 a month', '<a href="https://littlewarden.com/pricing">Pricing</a>')
  const FATHOM = row('Fathom', '$15 a month', '<a href="https://usefathom.com/">Site</a>')
  const HEADS = ['Tool', 'What it does well', 'Source']

  test('rows headed by companies and linking their sites: neither their prices nor their price lists', async () => {
    expect(await sign(table(HEADS, OH, LITTLE, FATHOM))).toBeUndefined()
    // under a title across the table, and in a table without headings
    expect(await sign(`<h2>Alternatives</h2><table><tr><th colspan="3">Tools</th></tr>${OH}${LITTLE}</table>`)).toBeUndefined()
  })

  test('on a page that compares, the lines beside this site’s own, by its domain or its og:site_name', async () => {
    const body = (us: string) => `<h2>${us} vs PageSpeed</h2>${table(['', us, 'PageSpeed'], row('Price', 'Free', '$20 a month'), row('Pages', 'All', 'One'))}`
    expect(await sign(body('Acme Watch'))).toBeUndefined()
    expect(await sign(body('Acme&nbsp;Watch (us)'))).toBeUndefined()
    expect(await sign(body('<img src="/logo.svg" alt="Acme Watch">'))).toBeUndefined()
    expect(await sign(body('Watcher'), '<meta property="og:site_name" content="Watcher">')).toBeUndefined()
    // without this site's name in it, the table isn't known to be about others
    expect(await sign(body('Basic'))).toBe('the price "$20"')
    const spans = `<h2>Acme Watch vs PageSpeed</h2><table><tr><th colspan="2">Plan</th><th>Acme Watch</th><th>PageSpeed</th></tr>
      <tr><td rowspan="2">Price</td><td>month</td><td>0</td><td>$20</td></tr><tr><td>year</td><td>0</td><td>$200</td></tr></table>`
    expect(await sign(spans)).toBeUndefined()
  })

  test('this site’s own price still counts: in its line of the table, beside the table, and in a table of its plans', async () => {
    expect(await sign(`<h2>Alternatives</h2>${table(['', 'Acme Watch', 'PageSpeed'], row('Price', '9 € a month', '$20 a month'))}`)).toBe('the price "9 €"')
    expect(await sign(`${table(HEADS, OH, LITTLE)}<p>Watch a site for 9 € a month.</p>`)).toBe('the price "9 €"')
    expect(await sign(`<h2>Compare plans</h2>${table(['', 'Acme Watch Basic', 'Acme Watch Pro'], row('Price', '9 €', '29 €'))}`)).toBe('the price "9 €"')
    // rows and cells whose end tags are left out, as HTML allows
    const unclosed = '<h2>Alternatives</h2><table><tr><th>Tool<th>Price<tr><td>PageSpeed<td>$20<tr><td>Acme Watch<td>9 €</table>'
    expect(await sign(unclosed)).toBe('the price "9 €"')
    const inner = table(HEADS, OH, LITTLE)
    expect(await sign(`<table><tr><td>${inner}</td><td>Our watch: 9 €</td></tr></table>`)).toBe('the price "9 €"')
  })

  // the site writes this text, and nothing can interrupt what reads it
  test.each<[string, string]>([
    [
      'a name of brackets never closed',
      `<meta property="og:site_name" content="${'('.repeat(150)}"><h2>Alternatives</h2><table><tr><th>${'('.repeat(300_000)}<th>b</table>`,
    ],
    ['cells that span ten thousand places each', `<table>${'<tr><td colspan=100 rowspan=100>a'.repeat(10_000)}</table>`],
    ['one wide row over a great many empty ones', `<table><tr>${'<td colspan=100>a'.repeat(1000)}${'<tr>'.repeat(200_000)}</table>`],
    ['a number of 200 thousand digits', `<p>${'1'.repeat(200_000)}</p><p>${'1 '.repeat(100_000)}</p>`],
    ['a heading of half a megabyte over many tables', `<h2>${'a '.repeat(250_000)}</h2>${'<table><tr><td>a</table>'.repeat(10_000)}`],
    ['many tables that span', `<table><tr><td colspan=100 rowspan=100>a${'<tr>'.repeat(99)}</table>`.repeat(1000)],
  ])(
    'junk: %s are read at once, and the price beside them still counts',
    async (_, junk) => {
      expect(await sign(`${junk}<p>Basic package: 99 € a month</p>`)).toBe('the price "99 €"')
    },
    5000,
  )

  test('a shop’s table of goods is its own: its own brand among others, a link to a maker’s site, a button to buy', async () => {
    const goods = ['Výrobok', 'Cena', 'Viac']
    expect(await sign(table(goods, row('Garmin', '99 €', ''), row('Acme Watch', 'vypredané', '')))).toBe('the price "99 €"')
    expect(await sign(table(goods, row('<a href="https://www.bosch.com">Bosch</a>', '99 €', '')))).toBe('the price "99 €"')
    const linked = [row('<a href="https://www.bosch.com">Bosch</a>', '99 €', ''), row('<a href="https://www.makita.com">Makita</a>', '89 €', '')]
    expect(await sign(`<h2>Compare our drills</h2>${table(goods, ...linked)}`)).toBe('the price "99 €"')
    expect(await sign(`<h2>Porovnanie</h2>${table(goods, row('Garmin', '99 €', ''), row('Acme Watch', 'vypredané', ''))}`)).toBe('the price "99 €"')
    expect(await sign(`<h2>Compare plans</h2>${table(['Acme Watch', 'Basic', 'Pro'], row('Price', '9 €', '29 €'))}`)).toBe('the price "9 €"')
    expect(await sign(`<h2>Compare plans</h2>${table(['', 'Acme Watch', 'Pro'], row('Price', 'Free', '29 €'))}`)).toBe('the price "29 €"')
    // rivals named under an earlier heading say nothing of a table under its own
    const plans = table(['', 'Acme Watch', 'Pro'], row('Price', 'Free', '29 €'))
    expect(await sign(`<h2>Acme Watch vs PageSpeed</h2><p>Hi</p><h2>Plans</h2>${plans}`)).toBe('the price "29 €"')
    // the corner titles the table, also under a heading that names rivals
    expect(await sign(`<h2>Alternatives</h2>${table(['Acme Watch', 'Basic', 'Pro'], row('Price', '9 €', '29 €'))}`)).toBe('the price "9 €"')
    const buy = '<button>Add</button>'
    const makers = [row('<a href="https://www.bosch.com">Bosch</a>', '99 €', buy), row('<a href="https://www.makita.com">Makita</a>', '89 €', buy)]
    expect(await sign(`<h2>Compare our drills</h2>${table(goods, ...makers)}`)).toBe('the price "99 €"')
  })
})

test('a price whose currency comes first is quoted whole', async () => {
  expect(await sign('Only £34.99 a month')).toBe('the price "£34.99"')
  expect(await sign('From € 1 290 a year')).toBe('the price "€ 1 290"')
  expect(await sign('€9 2 sites')).toBe('the price "€9"')
  expect(await sign('€1,290.50 a year')).toBe('the price "€1,290.50"')
  expect(await sign('EUR 1 290,50 a year')).toBe('the price "EUR 1 290,50"')
  expect(await sign('Only $5.')).toBe('the price "$5"')
  expect(await sign('Een fonds van €480 miljoen')).toBeUndefined()
})

test('an offer that costs nothing is no sale; one with a price anywhere, or that names none, is', async () => {
  const offer = (node: object) => sign('Hello', `<script type="application/ld+json">${JSON.stringify(node)}</script>`)
  for (const free of [
    { '@type': 'WebApplication', name: 'Scan', offers: { '@type': 'Offer', price: 0, priceCurrency: 'EUR' } },
    { '@type': 'Product', name: 'Scan', offers: [{ '@type': 'Offer', price: '0.00' }] },
    { '@type': 'Offer', price: '0,00 €' },
    {
      '@graph': [
        { '@type': 'Product', name: 'Scan', offers: { '@id': '#free' } },
        { '@type': 'Offer', '@id': '#free', price: 0 },
      ],
    },
  ])
    expect(await offer(free)).toBeUndefined()
  for (const sold of [
    {
      '@type': 'Product',
      name: 'Plan',
      offers: [
        { '@type': 'Offer', price: 0 },
        { '@type': 'Offer', price: '9' },
      ],
    },
    { '@type': 'AggregateOffer', lowPrice: 0, highPrice: 49, offers: [{ '@type': 'Offer', price: 0 }] },
    { '@type': 'Offer', priceSpecification: [{ price: 0 }, { price: 9 }] },
    { '@type': 'Offer', price: 0, priceSpecification: [{ price: '0,90' }] },
    { '@type': 'Offer', price: ' ' },
    { '@type': 'AggregateOffer', lowPrice: '0', offerCount: 3 },
    { '@type': 'Offer', price: '0 - 49' },
    { '@type': 'Product', name: 'Shoes' },
  ])
    expect(await offer(sold)).toBe('Product or Offer JSON-LD')
})

test('a plain statement that the whole offer is for businesses only, in four languages, apart from the heading before it', async () => {
  for (const said of [
    'Our products and services are for businesses only.',
    'Our products are for businesses only, such as shops and workshops.',
    'We sell exclusively to business customers.',
    'We do not sell to consumers',
    'The platform is only available to businesses.',
    'Our services are offered solely to businesses.',
    'Unser Angebot richtet sich ausschließlich an Unternehmer im Sinne des § 14 BGB.',
    'Unsere Lieferungen und Leistungen erfolgen ausschließlich an Unternehmer (§ 14 BGB).',
    'Wir verkaufen nicht an Verbraucher.',
    'Naše produkty a služby sú len pre podnikateľov, napríklad remeselníkov.',
    'Predávame výhradne podnikateľom.',
    'Naše služby jsou určeny pouze pro podnikatele.',
    'Neprodáváme spotřebitelům.',
  ])
    expect(await businessesOnly(`<nav>Shop</nav><h2>Terms</h2><p>Welcome. ${said}</p><p>Bye.</p>`)).toBe(said.replace(/\.$/, ''))
})

test('a part of the offer, businesses among others, a negation, a question or a clause say nothing of the kind', async () => {
  for (const text of [
    'Plans for businesses of every size.',
    'Naše produkty nie sú len pre firmy, ale aj pre domácnosti.',
    'Naše produkty nejsou jen pro firmy, ale i pro domácnosti.',
    'Unser Angebot richtet sich nicht nur an Unternehmer.',
    'Our products are not only for businesses but for families too.',
    'Our products are only for businesses, but also for families.',
    'Our products are only for businesses, and for families too.',
    'Our products are only available to businesses and individuals in Germany.',
    'Wir verkaufen nur an Unternehmen und Privatkunden in Deutschland.',
    'Predávame len firmám a domácnostiam na Slovensku.',
    'Produkty sú len pre firmy, no predávame aj domácnostiam.',
    'Our products are for businesses only, such as shops, and private customers.',
    'We share your data only with companies that help us run our platform.',
    'Our products are made only by companies we trust.',
    'Our products are only for businesses?',
    'The Pro plan is for businesses only.',
    'The Team and Enterprise plans are for businesses only.',
    'Our business plans are for companies only.',
    'Our enterprise software is only available to businesses.',
    'Our wholesale shop is for businesses only.',
    'Our leasing offer is for businesses only.',
    'Firemné plány sú len pre podnikateľov.',
    'Velkoobchodní e-shop je pouze pro podnikatele.',
    'Dieses Angebot richtet sich nur an Gewerbekunden.',
    'Zľavy na produkty sú len pre firmy.',
    'Slevy na zboží jsou pouze pro firmy.',
    'Discounts on all products are for business customers only.',
    'Invoice payment for our services is available only to business customers.',
    'Nie je pravda, že naše služby sú len pre firmy.',
    'Many people think our services are only for companies.',
    'Diese Geschäftsbedingungen gelten nur gegenüber Unternehmern.',
    'Der Kauf auf Raten ist in unserem Shop nur für Geschäftskunden möglich.',
  ])
    expect({ text, said: await businessesOnly(`<p>${text}</p>`) }).toEqual({ text, said: undefined })
})

test('a statement under the heading of a part of the offer, or with an exception in brackets, is none', async () => {
  for (const heading of ['Wholesale', 'Veľkoobchod', 'Operatívny leasing', 'Pro plan', 'Teil B'])
    expect(await businessesOnly(`<h2>${heading}</h2><p>Our products are for businesses only.</p>`)).toBeUndefined()
  // named one level up, or broken over two lines
  for (const headings of ['<h1>Veľkoobchodné podmienky</h1><h2>1. Úvod</h2>', '<h2>Teil B</h2><h3>1. Geltung</h3>', '<h2>Terms<br>Wholesale</h2>'])
    expect(await businessesOnly(`${headings}<p>Our products are for businesses only.</p>`)).toBeUndefined()
  // a part that has ended says nothing of the next one
  const ended = '<h2>Wholesale</h2><h3>Prices</h3><p>Ask us.</p><h2>Who may buy</h2><p>Our products are for businesses only.</p>'
  expect(await businessesOnly(ended)).toBe('Our products are for businesses only')
  expect(await businessesOnly('<h2>Who may buy</h2><p>Our products are for businesses only.</p>')).toBe('Our products are for businesses only')
  for (const text of [
    'Our products are for businesses only (except the e-shop, open to everyone).',
    'Naše produkty sú len pre firmy (neplatí pre e-shop).',
    'Our products are for businesses only (bulk orders).',
  ])
    expect(await businessesOnly(`<p>${text}</p>`)).toBeUndefined()
})

test('junk: a page that writes the marks headings are found by is read at once', async () => {
  expect(await businessesOnly(`<p>${'⁋1'.repeat(200_000)}</p><p>Our products are for businesses only.</p>`)).toBe('Our products are for businesses only')
  const long = `<h1>${'a '.repeat(250_000)}</h1>${'<p>a</p>'.repeat(15_000)}<p>Our products are for businesses only.</p>`
  expect(await businessesOnly(long)).toBe('Our products are for businesses only')
}, 5000)

test('a consumer’s right to withdraw is heard in its usual words, and a consent taken back or a right denied is none', async () => {
  for (const text of [
    'You have the right to withdraw from this contract within 14 days.',
    'If you are a consumer, you may withdraw from the contract.',
    'You may cancel your order within 14 days of delivery.',
    'Sie können Ihre Bestellung innerhalb von 14 Tagen widerrufen.',
    'Verbraucher haben ein vierzehntägiges Widerrufsrecht.',
    'Verbraucher haben das Recht, den Vertrag zu widerrufen, wenn die Ware nicht benutzt wurde.',
    'Spotrebiteľ je oprávnený odstúpiť od zmluvy.',
    'Kupujúci má právo do 14 dní odstúpiť od zmluvy.',
    'Tovar môžete vrátiť do 14 dní bez udania dôvodu.',
    'Kupující má právo od kupní smlouvy odstoupit do 14 dnů.',
  ])
    expect({ text, heard: await speaksToConsumers(`<p>${text}</p>`) }).toEqual({ text, heard: true })
  for (const text of [
    'You have the right to withdraw your consent at any time.',
    'Sie haben das Recht, innerhalb der Laufzeit zu kündigen.',
    'Verbrauchern steht kein Widerrufsrecht zu.',
    'If you use the free scan as a consumer, nothing here limits the rights your law gives you.',
  ])
    expect({ text, heard: await speaksToConsumers(`<p>${text}</p>`) }).toEqual({ text, heard: false })
})

describe('a site that sells to businesses only', () => {
  const servers: ReturnType<typeof site>[] = []
  afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))
  const serve = (said: string, links = '', more: Parameters<typeof site>[0] = {}) => {
    const long = Array.from({ length: 40 }, () => 'The price is due in advance and we keep the service running.').join(' ')
    const fixture = site(
      {
        '/': html('<title>Acme</title>', `<main>Watch your site for 9 € a month</main><footer><a href="/terms">Terms</a>${links}</footer>`, 'en'),
        '/terms': html('<title>Terms</title>', `<h1>Terms</h1><p>${said}</p><p>${long}</p>`, 'en'),
        ...more,
      },
      ['/'],
    )
    servers.push(fixture)
    return fixture.ctx()
  }
  const ONLY = 'Our products are for businesses only.'
  const COOKIES = '<a href="#c">Withdraw your cookie consent</a>'

  test('is a person’s to judge in all three: the terms alone don’t shut consumers out', async () => {
    const judged = {
      state: 'manual' as const,
      evidence: expect.stringMatching(/Its terms say "Our products are for businesses only"\. Look whether .* keeps consumers out/),
    }
    const ctx = serve(ONLY, COOKIES)
    for (const check of [withdrawalFunction, statement, terms]) expect(await check(ctx)).toEqual(judged)
    // the same for a statement that falls short
    const weak = serve(ONLY, '<a href="/accessibility">Accessibility</a>', { '/accessibility': html('<title>A</title>', 'We try.', 'en') })
    expect(await statement(weak)).toEqual(judged)
  })

  test('a statement whose page refuses the checker is still couldn’t measure', async () => {
    const refused = serve(ONLY, '<a href="/accessibility">Accessibility</a>', { '/accessibility': () => new Response('no', { status: 403 }) })
    expect(await statement(refused)).toMatchObject({ state: 'error', reason: 'refused' })
  })

  test('junk: terms that couldn’t be read may speak to consumers, so nothing is excused by the others', async () => {
    const ctx = serve(ONLY, '<a href="/conditions">Conditions of sale</a>', { '/conditions': () => new Response('gone', { status: 404 }) })
    expect(await withdrawalFunction(ctx)).toMatchObject({ state: 'fail' })
  })

  test('junk: the home page’s own words don’t excuse it: only the terms bind', async () => {
    const home = html('<title>Acme</title>', `<h3>Bulk</h3><p>${ONLY}</p>Watch for 9 € <a href="/terms">Terms</a>`, 'en')
    expect(await withdrawalFunction(serve('Welcome.', '', { '/': home }))).toMatchObject({ state: 'fail' })
  })

  test('junk: a shop that doesn’t say so, or links a consumer’s returns, is asked for all three as before', async () => {
    for (const ctx of [serve('Welcome to our plans.'), serve(ONLY, '<a href="/returns">Returns</a>')]) {
      expect(await withdrawalFunction(ctx)).toMatchObject({ state: 'fail' })
      expect(await statement(ctx)).toMatchObject({ state: 'fail' })
      expect(await terms(ctx)).toMatchObject({ state: 'fail' })
    }
  })
})
