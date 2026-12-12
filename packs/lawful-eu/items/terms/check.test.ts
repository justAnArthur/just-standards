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
    '/de/': home('de', '<a href="/datenschutz">Datenschutz</a>'),
  })
  expect((await terms(bad.ctx())).evidence).toBe(
    'the home page links no terms or rental conditions in its language (sk); it links "terms and conditions", not in sk',
  )
  expect((await terms(bad.ctx('/en/'))).evidence).toBe('"rental conditions" /missing answered 404')
  expect(await terms(bad.ctx('/de/'))).toEqual({ state: 'fail', evidence: 'the home page links no terms or rental conditions in its language (de)' })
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

test('a site that sells nothing needs substantive terms of use only, not the price, withdrawal and complaints', async () => {
  const blog = serve({
    '/': home('en', '<a href="/terms-of-use">Terms of use</a>', 'Notes on architecture, published weekly.'),
    '/terms-of-use': TERMS_OF_USE,
  })
  expect(await terms(blog.ctx())).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('"terms of use" /terms-of-use are terms to read; the home page sells nothing'),
  })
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

test('junk: a site that sells nothing still needs terms to read, not one line', async () => {
  const junk = serve({
    '/': home('en', '<a href="/terms">Terms of use</a>', 'Notes on architecture.'),
    '/terms': html('', '<p>Use at your own risk.</p>', 'en'),
  })
  expect(await terms(junk.ctx())).toEqual({ state: 'fail', evidence: expect.stringMatching(/"terms of use" \/terms \d+ words, under 250/) })
})
