import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import prices, { numberOf } from './check.ts'

const sites: ReturnType<typeof site>[] = []
const run = async (routes: Parameters<typeof site>[0]) => {
  const served = site(routes)
  sites.push(served)
  return prices(served.ctx())
}
const page = (body: string, head = '') =>
  html(
    `<title>Acme</title>${head}`,
    `<nav><a href="/">Home</a></nav><main><h1>Acme</h1><p>Cars for hire in Bratislava, with insurance and winter tyres.</p>${body}</main>`,
  )
const home = page('<a href="/pricing">Pricing</a>')
const offer = (fields: Record<string, unknown>) =>
  `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: 'Car', offers: { '@type': 'Offer', ...fields } })}</script>`
afterAll(() => sites.forEach(({ server }) => server.stop(true)))

describe('prices an agent can read are met', () => {
  test.each([
    ['amounts in text', '<p>City car 29 € a day</p>'],
    ['another currency', '<p>City car $29 a day</p>'],
    ['yen', '<p>City car ¥2900</p>'],
    ['on request', '<p>Every fleet is different: prices on request.</p>'],
    ['an offer the page shows, grouped its own way', `<p>Van 1 290,00 €</p>${offer({ price: '1290.00', priceCurrency: 'EUR' })}`],
    ['an offer behind a switch', `<p>29 €</p><p hidden>290 €</p>${offer({ price: 290, priceCurrency: 'EUR' })}`],
    [
      'a currency on the price specification',
      `<p>29 €</p>${offer({ priceSpecification: { '@type': 'UnitPriceSpecification', price: 29, priceCurrency: 'EUR' } })}`,
    ],
    ['spaces written as entities', `<p>1&nbsp;290&nbsp;Kč</p>${offer({ price: 1290, priceCurrency: 'CZK' })}`],
    ['raised cents', `<p><span>€9</span><sup>99</sup></p>${offer({ price: '9.99', priceCurrency: 'EUR' })}`],
    ['a number in the next cell', `<table><tr><td>2</td><td>1 290 Kč</td></tr></table>${offer({ price: 1290, priceCurrency: 'CZK' })}`],
    ['a free offer', `<p>29 €</p>${offer({ price: 0 })}`],
  ])('%s', async (_, body) => expect(await run({ '/': home, '/pricing': page(body) })).toMatchObject({ state: 'pass' }))
})

describe('junk: prices only machines or only scripts have are not met', () => {
  test.each([
    ['only a script holds them', '<div id="plans"></div><script>window.plans=[{"price":29}]</script>'],
    ['an offer without a currency', `<p>29 €</p>${offer({ price: 29 })}`],
    ['an offer in words', `<p>29 €</p>${offer({ price: 'cheap', priceCurrency: 'EUR' })}`],
  ])('%s', async (_, body) => expect(await run({ '/': home, '/pricing': page(body) })).toMatchObject({ state: 'fail' }))
  test('a page its scripts draw', async () =>
    expect((await run({ '/': home, '/pricing': html('<title>Pricing</title>', '<div id="root"></div><script src="/a.js"></script>') })).state).toBe('fail'))
})

test('a site without a price list owes none', async () => {
  expect((await run({ '/': page('<p>Our rooms look over the lake.</p>') })).state).toBe('na')
  // prizes, and another site's price list
  expect(
    (await run({ '/': page('<a href="/preise-und-auszeichnungen">Preise &amp; Auszeichnungen</a><a href="https://other.example/pricing">Pricing</a>') })).state,
  ).toBe('na')
})
describe('prices in the ways shops write them are met, whatever a tracker holds', () => {
  const tracker = '<script>dataLayer.push({"price":"120"})</script>'
  test.each(['1 290,- Kč', '750,-', '120 Euro', '95 euros', '120 złotych', '6500 forint', '12.000,-Ft', '350 korún', '1.290,– €'])('%s', async written =>
    expect((await run({ '/': home, '/pricing': page(`<p>Izba ${written}</p>${tracker}`) })).state).toBe('pass'),
  )
  test('a number without its currency goes to a person', async () =>
    expect((await run({ '/': home, '/pricing': page(`<p>Double room 135 per night</p>${tracker}`) })).state).toBe('manual'))
  test('a list in panels that open goes to a person', async () =>
    expect((await run({ '/': home, '/pricing': page(`<div style="display:none">Izba 120 €</div>${tracker}`) })).state).toBe('manual'))
  test('a list outside <main>', async () =>
    expect(
      (
        await run({
          '/': home,
          '/pricing': html('<title>Ceny</title>', `<main><h1>Naše ceny pre rok 2027 a všetky izby</h1></main><section>Izba 120 €</section>${tracker}`),
        })
      ).state,
    ).toBe('pass'))
  test('the data of an offer is no script', async () =>
    expect((await run({ '/': home, '/pricing': page(`<img src="/a.png" alt="">${offer({ price: 30, priceCurrency: 'EUR' })}`) })).state).toBe('manual'))
  test('a picture alone', async () =>
    expect((await run({ '/': home, '/pricing': html('<title>Ceny</title>', '<img src="/a.png" alt="">') })).state).toBe('manual'))
  test('a currency as a sign is named as such', async () =>
    expect((await run({ '/': home, '/pricing': page(`<p>29 €</p>${offer({ price: 29, priceCurrency: '€' })}`) })).evidence).toContain('such as EUR'))
})
test('what is said outside the price list itself settles nothing', async () => {
  const around = (body: string) =>
    html(
      '<title>Pricing</title>',
      `<header><a href="/cart">0,00 €</a></header><nav><a href="/contact">Contact us</a></nav><main><h1>Cenník</h1><p>Ceny platia od januára pre všetky izby v hoteli.</p>${body}</main>`,
    )
  expect((await run({ '/': home, '/pricing': around('<img src="/prices.png" alt="">') })).state).toBe('manual')
  expect((await run({ '/': home, '/pricing': around('<p>Free parking.</p><script>window.plans=[{"price":29}]</script>') })).state).toBe('fail')
})
test('a price of the data that was not found on the page goes to a person', async () =>
  expect((await run({ '/': home, '/pricing': page(`<p>29 €</p>${offer({ price: 19, priceCurrency: 'EUR' })}`) })).state).toBe('manual'))
test('pictures and a PDF go to a person', async () => {
  expect((await run({ '/': home, '/pricing': page('<img src="/prices.png" alt="">') })).state).toBe('manual')
  expect((await run({ '/': home, '/pricing': () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) })).state).toBe('manual')
})
test('a price list that does not answer is not measured', async () =>
  expect(await run({ '/': home, '/pricing': () => new Response('', { status: 503 }) })).toMatchObject({ state: 'error', reason: 'unavailable' }))
test('a price is one number however it is written', () => {
  for (const written of ['1290', '1 290', '1,290', '1.290,00', '1,290.00', '€1,290']) expect(numberOf(written)).toBe(1290)
  expect(numberOf('9,90')).toBe(9.9)
  expect(numberOf('free')).toBeUndefined()
})
