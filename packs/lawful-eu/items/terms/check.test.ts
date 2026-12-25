import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import terms from './check.ts'

const home = (lang: string, links: string, main = 'Požičovňa áut od 29 € na deň <a href="/rezervacia">Rezervovať</a>') =>
  html('<title>Acme</title>', `<main>${main}</main><footer>${links}</footer>`, lang)
const filler = (sentence: string, times: number) => Array.from({ length: times }, () => sentence).join(' ')
const VOP = html(
  '<title>VOP</title>',
  `<h1>Všeobecné obchodné podmienky</h1>
  <p>Cena prenájmu sa určuje podľa cenníka; platba prebieha vopred kartou alebo prevodom.</p>
  <p>Spotrebiteľ môže rezerváciu zrušiť (storno) do 48 hodín pred prevzatím vozidla bez poplatku.</p>
  <p>${filler('Nájomca zodpovedá za vozidlo počas celej doby prenájmu a vráti ho v stave, v akom ho prevzal.', 20)}</p>`,
  'sk',
)
const REKLAMACNY = html(
  '<title>Reklamačný poriadok</title>',
  `<h1>Reklamačný poriadok</h1><p>${filler('Reklamáciu služby uplatní spotrebiteľ e-mailom alebo osobne a vybavíme ju do 30 dní.', 25)}</p>`,
  'sk',
)

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0]) => {
  const fixture = site(routes, ['/'])
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

test('passes terms and a complaints procedure that cover the price, cancellation and complaints, and leaves the privacy terms out', async () => {
  const good = serve({
    '/': home(
      'sk',
      '<a href="/sluzby/vop">Všeobecné obchodné podmienky</a><a href="/sluzby/reklamacny-poriadok">Reklamačný poriadok</a><a href="/podmienky-gdpr">Podmienky ochrany osobných údajov</a>',
    ),
    '/sluzby/vop': VOP,
    '/sluzby/reklamacny-poriadok': REKLAMACNY,
  })
  expect(await terms(good.ctx())).toEqual({
    state: 'pass',
    evidence:
      '"všeobecné obchodné podmienky" /sluzby/vop, "reklamačný poriadok" /sluzby/reklamacny-poriadok cover the price, withdrawal or cancellation, and complaints',
  })
})

test('fails terms in another language, a broken link, and no link at all', async () => {
  const bad = serve({
    '/': home('sk', '<a href="/terms">Terms and conditions</a>'),
    '/en/': home('en', '<a href="/missing">Rental conditions</a>'),
    '/de/': home('de', '<a href="/datenschutz">Datenschutz</a>', 'Autovermietung ab 29 € pro Tag'),
  })
  expect((await terms(bad.ctx())).evidence).toBe(
    'the site sells (a link to "rezervovať"), and the home page links no terms or rental conditions in its language (sk); it links "terms and conditions", not in sk',
  )
  expect((await terms(bad.ctx('/en/'))).evidence).toBe('"rental conditions" /missing answered 404')
  expect(await terms(bad.ctx('/de/'))).toEqual({
    state: 'fail',
    evidence: 'the site sells (the price "29 €"), and the home page links no terms or rental conditions in its language (de)',
  })
})

test('junk: "Obchodné podmienky" linked to a page of one line, to the home page served again, and to a PDF', async () => {
  const junk = serve({
    '/': home('sk', '<a href="/vop">Obchodné podmienky</a>'),
    '/vop': html('', '<p>Obchodné podmienky platia. Cena podľa dohody.</p>', 'sk'),
    '/soft/': home('sk', '<a href="/soft/">Obchodné podmienky</a>'),
    '/pdf/': home('sk', '<a href="/vop.pdf">Obchodné podmienky</a>'),
    '/vop.pdf': () => new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }),
  })
  expect(await terms(junk.ctx())).toEqual({ state: 'fail', evidence: expect.stringMatching(/"obchodné podmienky" \/vop \d+ words, under 250/) })
  expect((await terms(junk.ctx('/soft/'))).evidence).toContain('serves the same text as the home page')
  expect((await terms(junk.ctx('/pdf/'))).evidence).toContain('/vop.pdf is a PDF')
})

test('junk: a long page named like terms that says nothing about cancellation or complaints, and English terms behind a Slovak label', async () => {
  const junk = serve({
    '/': home('sk', '<a href="/vop">Všeobecné obchodné podmienky</a>'),
    '/vop': html('', `<h1>Obchodné podmienky</h1><p>${filler('Ceny sú uvedené vrátane DPH a sú platné pre celé územie Slovenska bez výnimky.', 30)}</p>`, 'sk'),
    '/en/': home('sk', '<a href="/en/terms">Obchodné podmienky</a>'),
    '/en/terms': html('', `<p>${filler('The price is paid in advance; you may cancel, and complaints go to our office.', 30)}</p>`, 'en'),
  })
  expect((await terms(junk.ctx())).evidence).toBe(
    'the site sells (a link to "rezervovať"), and "všeobecné obchodné podmienky" /vop say nothing in sk about withdrawal or cancellation, complaints or liability',
  )
  expect((await terms(junk.ctx('/en/'))).evidence).toContain('/en/terms is in en, not sk')
})

const TERMS_OF_USE = html(
  '<title>Terms of use</title>',
  `<h1>Terms of use</h1><p>${filler('By using this website you agree to these terms; the content is provided for information and may change without notice.', 15)}</p>`,
  'en',
)

test('a site that shows no sign of selling is not applicable, with or without terms of use: no law asks a brochure site for terms', async () => {
  const blog = serve({
    '/': home('en', '<a href="/terms-of-use">Terms of use</a>', 'Notes on architecture, published weekly.'),
    '/terms-of-use': TERMS_OF_USE,
    '/bare/': home('en', '<a href="/about">About</a>', 'Notes on architecture, published weekly.'),
  })
  for (const path of ['/', '/bare/'])
    expect(await terms(blog.ctx(path))).toEqual({ state: 'na', evidence: expect.stringContaining('the home page shows no sign of selling') })
})

// alnatura.de's home page: "Preise" is prices and prizes in German; beside "Auszeichnungen" (awards) it is prizes
test('a link to "Preise & Auszeichnungen" (prizes and awards) is no price list: a price-list word counts only as the whole label', async () => {
  const brand = serve({
    '/': home(
      'de',
      '<a href="/nutzungsbedingungen">Nutzungsbedingungen</a>',
      'Bio-Lebensmittel <a href="/de-de/ueber-uns/auszeichnungen/">Preise &amp; Auszeichnungen</a>',
    ),
    '/nutzungsbedingungen': TERMS_OF_USE,
    '/list/': home('de', '<a href="/about">Über uns</a>', 'Friseur in Köln <a href="/leistungen">Preise</a>'),
  })
  expect(await terms(brand.ctx())).toEqual({ state: 'na', evidence: expect.stringContaining('the home page shows no sign of selling') })
  expect((await terms(brand.ctx('/list/'))).evidence).toStartWith('the site sells (a link to "preise")')
})

test('a link to a price list or a booking, written in capitals, is a sign of selling', async () => {
  const studio = serve({
    '/': home('en', '<a href="/about">About</a>', 'Yoga classes in Vienna <a href="/pricing">Pricing</a>'),
    '/book/': home('en', '<a href="/about">About</a>', 'Yoga classes in Vienna <a href="/classes">Book Now</a>'),
  })
  expect((await terms(studio.ctx())).evidence).toStartWith('the site sells (a link to "pricing")')
  expect((await terms(studio.ctx('/book/'))).evidence).toStartWith('the site sells (a link to "book now")')
  // "Prices" as a whole label is a price list too (new in v6: before, only "Pricing" counted in English)
  const rates = serve({ '/': home('en', '<a href="/about">About</a>', 'Guitar lessons in Cork <a href="/our-rates">Prices</a>') })
  expect((await terms(rates.ctx())).evidence).toStartWith('the site sells (a link to "prices")')
})

test('Hungarian terms that state the "ár" (price) of a selling site pass: word edges read accented letters', async () => {
  const shop = serve({
    '/': home('hu', '<a href="/aszf">Általános Szerződési Feltételek</a>', 'Autókölcsönzés 9 990 Ft/nap <a href="/kosar">Kosár</a>'),
    '/aszf': html(
      '<title>ÁSZF</title>',
      `<h1>Általános Szerződési Feltételek</h1><p>A bérlés ár a mindenkori árlista szerint, a foglaláskor fizetendő.</p>
      <p>A fogyasztó 14 napon belül indoklás nélkül elállhat; az elállás joga a szolgáltatás megkezdéséig áll fenn.</p>
      <p>${filler('Panasz esetén ügyfélszolgálatunk 30 napon belül írásban válaszol, és tájékoztat a békéltető testületről.', 20)}</p>`,
      'hu',
    ),
  })
  expect(await terms(shop.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('cover the price') })
})

test('junk: a selling site whose terms are one line of text', async () => {
  const junk = serve({
    '/': home('en', '<a href="/terms">Terms of use</a>', 'Architecture courses from €49 <a href="/checkout">Checkout</a>'),
    '/terms': html('', '<p>Use at your own risk.</p>', 'en'),
  })
  expect(await terms(junk.ctx())).toEqual({ state: 'fail', evidence: expect.stringMatching(/"terms of use" \/terms \d+ words, under 250/) })
})

test('a Slovak site that declares lang="en" is read in Slovak, the language its visitors read', async () => {
  const prose =
    'Požičovňa áut v Bratislave od 29 € na deň. Ponúkame vozidlá, ktoré sú pravidelne servisované, a ak potrebujete auto na dlhšie, máme pre vás zľavy. Môžete si ho rezervovať online alebo nám zavolať, sme tu pre vás aj cez víkend.'
  const shop = serve({
    '/': html(
      '<title>Acme</title>',
      `<main>${prose} <a href="/rezervacia">Rezervovať</a></main><footer><a href="/vop">Všeobecné obchodné podmienky</a></footer>`,
      'en',
    ),
    '/vop': VOP.replace('lang="sk"', 'lang="en"'),
  })
  const outcome = await terms(shop.ctx())
  expect(outcome.evidence).not.toContain('not in en')
  expect(outcome.evidence).toContain('"všeobecné obchodné podmienky" /vop')
})

// rijksoverheid.nl's home page, real scans of 2026-12-13: a news headline "€480 miljoen voor 55.000 nieuwe woningen" read as a price
test('an amount in millions or thousands is a figure about money, not a price: a news site with budgets in it sells nothing', async () => {
  const news = serve({
    '/': home('nl', '<a href="/contact">Contact</a>', '<h3>€480 miljoen voor 55.000 nieuwe woningen</h3><p>Kabinet trekt €2,5 mld. uit; boete van €40m.</p>'),
    '/en/': home('en', '<a href="/contact">Contact</a>', '<p>A £1.2bn fund and $300k in grants, and €10 Mio. for schools.</p>'),
    '/shop/': home('nl', '<a href="/contact">Contact</a>', '<h3>€480 miljoen voor woningen</h3><p>Abonnement vanaf €9,99 per maand</p>'),
  })
  for (const path of ['/', '/en/'])
    expect(await terms(news.ctx(path))).toEqual({ state: 'na', evidence: expect.stringContaining('the home page shows no sign of selling') })
  // the words around a real price are not scales: a Slovak preposition, a price per square metre, "cheaper", a ticket, tissues
  const shops = serve({
    '/': home('sk', '<a href="/kontakt">Kontakt</a>', '<p>Doprava 3,90 € k objednávke</p>'),
    '/m2/': home('sk', '<a href="/kontakt">Kontakt</a>', '<p>Dlažba €12 m² a podlaha €19 m2</p>'),
    '/de/': home('de', '<a href="/kontakt">Kontakt</a>', '<p>Jetzt €5 billiger</p>'),
    '/nl/': home('nl', '<a href="/contact">Contact</a>', '<p>€10 biljet voor het museum</p>'),
    '/en/': home('en', '<a href="/contact">Contact</a>', '<p>€3 tissues and €4 tissue paper</p>'),
  })
  for (const path of ['/', '/m2/', '/de/', '/nl/', '/en/']) expect((await terms(shops.ctx(path))).evidence).toStartWith('the site sells (the price')
  // a real price beside a figure still counts: the evidence quotes it from its currency to its first digit, as before
  expect((await terms(news.ctx('/shop/'))).evidence).toStartWith('the site sells (the price "€9,99")')
})

// just-standards.vercel.app, 2026-12-13: its comparison links a competitor's pricing page, which made it read as a shop
test("another site's price list is no sign of selling; this site's own /pricing is, and so is a cart on a shop platform", async () => {
  const brochure = serve({
    '/': home(
      'en',
      '<a href="/about">About</a>',
      'Compare us: <a href="https://ohdear.app/pricing">ohdear.app/pricing</a>, <a href="https://rival.example/pricing/">their plans</a>',
    ),
    '/own/': home('en', '<a href="/about">About</a>', 'Monitoring for agencies <a href="/pricing/">see plans</a>'),
    '/platform/': home('sk', '<a href="/kontakt">Kontakt</a>', 'Naše tričká <a href="https://brand-eshop.example/kosik"><svg></svg></a>'),
  })
  expect(await terms(brochure.ctx())).toEqual({ state: 'na', evidence: expect.stringContaining('the home page shows no sign of selling') })
  expect((await terms(brochure.ctx('/own/'))).evidence).toStartWith('the site sells (a link to "see plans")')
  expect((await terms(brochure.ctx('/platform/'))).evidence).toStartWith('the site sells (a link to "/kosik")')
})

test("terms a firewall challenges under a 200 are couldn't measure, never not met", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = serve({ '/': home('sk', '<a href="/vop">Všeobecné obchodné podmienky</a>'), '/vop': walled })
  expect(await terms(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining('firewall answered 200') })
})
