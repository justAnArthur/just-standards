import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import privacyPolicy, { policyGaps } from './check.ts'

const FOOTER_SK = '<p>Prevádzkovateľ: Acme Rent s.r.o., IČO 31322832</p>'
const page = (lang: string, footer: string, main = 'Požičovňa áut') => html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, lang)
const filler = (sentence: string, times: number) => Array.from({ length: times }, () => sentence).join(' ')

const POLICY_SK = page(
  'sk',
  FOOTER_SK,
  `<h1>Ochrana osobných údajov</h1>
  <p>Prevádzkovateľom je Acme Rent s.r.o., Hlavná 1, 811 01 Bratislava. Osobné údaje spracúvame na účel uzavretia a plnenia zmluvy o prenájme vozidla.</p>
  <p>Máte právo na prístup k údajom, na ich opravu, výmaz a obmedzenie spracúvania, právo na prenosnosť údajov a právo vzniesť námietku. Sťažnosť môžete podať Úradu na ochranu osobných údajov.</p>
  <p>${filler('Údaje uchovávame len po dobu nevyhnutnú na splnenie účelu a podľa zákonných lehôt, potom ich bezpečne vymažeme.', 25)}</p>`,
)
const POLICY_EN = page(
  'en',
  '',
  `<h1>Privacy policy</h1><p>The controller is Acme Rent s.r.o. We process personal data for the purpose of the rental contract.</p>
  <p>You have the right of access, rectification, erasure and restriction, the right to data portability and to object, and to complain to the supervisory authority.</p>
  <p>${filler('We keep the data only as long as the purpose and the law require, and then delete it securely from every system.', 15)}</p>`,
)

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0], sitemap?: string[]) => {
  const fixture = site(routes, sitemap)
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

const good = serve(
  {
    '/': page('sk', `<a href="/ochrana-osobnych-udajov">Ochrana osobných údajov</a>${FOOTER_SK}`),
    '/sluzby': page('sk', `<a href="/ochrana-osobnych-udajov">Ochrana osobných údajov</a>${FOOTER_SK}`),
    '/en': page('en', '<a href="/en/privacy"><img alt="Privacy policy" src="/i.svg"></a>'),
    '/ochrana-osobnych-udajov': POLICY_SK,
    '/en/privacy': POLICY_EN,
  },
  ['/', '/sluzby', '/en'],
)

test('passes Slovak and English pages that each link a policy in their language naming the controller, the purposes and the rights', async () => {
  expect(await privacyPolicy(good.ctx())).toMatchObject({
    state: 'pass',
    evidence: expect.stringContaining("pages link a privacy policy that names the controller, the purposes and the data subject's rights"),
  })
})

test('fails a page without the link and a link in another language', async () => {
  const bad = serve(
    {
      '/': page('sk', `<a href="/gdpr">Ochrana osobných údajov</a>${FOOTER_SK}`),
      '/a': page('sk', '<a href="/en/privacy">Privacy policy</a>'),
      '/b': page('sk', '<a href="/cookies">Pravidlá pre súbory cookie</a>'),
      '/gdpr': POLICY_SK,
      '/en/privacy': POLICY_EN,
    },
    ['/', '/a', '/b'],
  )
  const outcome = await privacyPolicy(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/a links no privacy policy in its language (sk); it links "privacy policy", not in sk')
  expect(outcome.evidence).toContain('/b links no privacy policy in its language (sk)')
})

test('junk: every page links "Ochrana osobných údajov" to a page that serves the home page again (a soft 200)', async () => {
  const home = page('sk', `<a href="/gdpr">Ochrana osobných údajov</a>${FOOTER_SK}`)
  const junk = serve({ '/': home, '/gdpr': home }, ['/'])
  expect(await privacyPolicy(junk.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('/gdpr serves the same text as the home page or a page that does not exist'),
  })
})

test('junk: a one-line policy, and a long page of filler with no purposes or rights', async () => {
  const oneLine = serve(
    { '/': page('sk', `<a href="/gdpr">Ochrana osobných údajov</a>${FOOTER_SK}`), '/gdpr': page('sk', '', 'Vaše údaje chránime. Acme Rent s.r.o.') },
    ['/'],
  )
  const outcome = await privacyPolicy(oneLine.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toMatch(/\/gdpr \d+ words, under 250/)

  const lorem = serve(
    {
      '/': page('sk', `<a href="/gdpr">Ochrana osobných údajov</a>${FOOTER_SK}`),
      '/gdpr': page(
        'sk',
        '',
        `<h1>Ochrana osobných údajov</h1>${filler('Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.', 40)}`,
      ),
    },
    ['/'],
  )
  const filled = await privacyPolicy(lorem.ctx())
  expect(filled.state).toBe('fail')
  expect(filled.evidence).toContain('does not name the controller (Acme Rent s.r.o.)')
  expect(filled.evidence).toContain('states no purposes in sk')
  expect(filled.evidence).toContain("names 0 of the data subject's rights in sk, under 3")
})

test('junk: a Slovak label on an English policy, and a policy as a PDF', async () => {
  const english = serve({ '/': page('sk', `<a href="/en/privacy">Ochrana osobných údajov</a>${FOOTER_SK}`), '/en/privacy': POLICY_EN }, ['/'])
  expect((await privacyPolicy(english.ctx())).evidence).toContain('/en/privacy is in en, not sk')

  const pdf = serve(
    {
      '/': page('sk', `<a href="/gdpr.pdf">Ochrana osobných údajov</a>${FOOTER_SK}`),
      '/gdpr.pdf': () => new Response('%PDF-1.7 policy', { headers: { 'content-type': 'application/pdf' } }),
    },
    ['/'],
  )
  expect((await privacyPolicy(pdf.ctx())).evidence).toContain('/gdpr.pdf is a PDF')
})

const POLICY_NL = page(
  'nl',
  '',
  `<h1>Privacyverklaring</h1><p>Verwerkingsverantwoordelijke is Acme Verhuur B.V., KvK 12345678. Wij verwerken persoonsgegevens voor de volgende doeleinden: het uitvoeren van de huurovereenkomst en de klantenservice.</p>
  <p>U heeft het recht op inzage, rectificatie en verwijdering van uw gegevens, op beperking van de verwerking, op overdraagbaarheid en het recht van bezwaar. U kunt een klacht indienen bij de Autoriteit Persoonsgegevens.</p>
  <p>${filler('Wij bewaren de gegevens niet langer dan nodig is voor het doel waarvoor ze zijn verzameld en volgens de wettelijke termijnen.', 15)}</p>`,
)
const POLICY_SV = page(
  'sv',
  '',
  `<h1>Integritetspolicy</h1><p>Personuppgiftsansvarig är Acme Uthyrning AB, org.nr 556123-4567. Vi behandlar personuppgifter för följande ändamål: att fullgöra hyresavtalet och ge kundservice.</p>
  <p>Du har rätt till tillgång till dina uppgifter, rättelse, radering och begränsning av behandlingen, rätt till dataportabilitet och rätt att invända. Du kan lämna klagomål till Integritetsskyddsmyndigheten (IMY).</p>
  <p>${filler('Vi sparar uppgifterna så länge det behövs för ändamålet och enligt lagstadgade tidsfrister, därefter raderas de på ett säkert sätt.', 15)}</p>`,
)
const POLICY_ET = page(
  'et',
  '',
  `<h1>Privaatsuspoliitika</h1><p>Vastutav töötleja on Acme Rent OÜ, Narva mnt 5, 10117 Tallinn.</p>
  <p>${filler('Isikuandmeid töödeldakse lepingu täitmiseks ja klienditeeninduseks ning neid säilitatakse seadusega ettenähtud tähtaja jooksul.', 25)}</p>`,
)

test('passes complete Dutch and Swedish policies, and a policy in a language without a word list on what needs no words', async () => {
  const nordic = serve(
    {
      '/': page('nl', '<a href="/privacy">Privacyverklaring</a><p>Acme Verhuur B.V.</p>'),
      '/sv': page('sv', '<a href="/sv/integritet">Integritetspolicy</a><p>Acme Uthyrning AB</p>'),
      '/privacy': POLICY_NL,
      '/sv/integritet': POLICY_SV,
    },
    ['/', '/sv'],
  )
  expect(await privacyPolicy(nordic.ctx())).toMatchObject({ state: 'pass' })

  const estonian = serve({ '/': page('et', '<a href="/privaatsus">Privacy</a>'), '/privaatsus': POLICY_ET }, ['/'])
  expect(await privacyPolicy(estonian.ctx())).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('in et the purposes and rights were not read (no word list for the language)'),
  })
})

test('the web agency a footer credit names is not the operator: the policy naming the company that runs the site passes', async () => {
  const credited = serve(
    {
      '/': page('sk', '<a href="/gdpr">Ochrana osobných údajov</a><p>© Acme Rent. Web vytvorilo Studio Pixel s.r.o.</p>'),
      '/gdpr': POLICY_SK,
    },
    ['/'],
  )
  expect(await privacyPolicy(credited.ctx())).toMatchObject({ state: 'pass' })
})

test('junk: a Dutch page of filler behind a "Privacyverklaring" link', async () => {
  const junk = serve(
    {
      '/': page('nl', '<a href="/privacy">Privacyverklaring</a><p>Acme Verhuur B.V.</p>'),
      '/privacy': page(
        'nl',
        '',
        `<h1>Privacyverklaring</h1><p>Acme Verhuur B.V.</p>${filler('Wij vinden uw privacy heel belangrijk en gaan zorgvuldig om met alles wat u ons toevertrouwt.', 25)}`,
      ),
    },
    ['/'],
  )
  const outcome = await privacyPolicy(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('states no purposes in nl')
})

// sygic.com's own wording: the controller named by its register number under "Company ID", without its legal form
test('the controller is named by a register number labelled "Company ID" (v7)', () => {
  const text = `The controller is the operator of this site, Company ID: 35 892 030, Mlynské Nivy 16, 821 09 Bratislava. ${filler('We keep the data only as long as the purpose and the law require.', 20)}`
  const gaps = policyGaps({ url: 'https://www.sygic.com/privacy', final: 'https://www.sygic.com/privacy', html: '', text, words: 300 }, undefined, [])
  expect(gaps).not.toContain('names no controller (a company with its legal form or ID)')
  // junk: an order's number is no controller
  const order = policyGaps(
    { url: 'https://shop.example/privacy', final: 'https://shop.example/privacy', html: '', text: text.replace('Company ID', 'Order ID No.'), words: 300 },
    undefined,
    [],
  )
  expect(order).toContain('names no controller (a company with its legal form or ID)')
})

test("a policy a firewall challenges under a 200 is couldn't measure, never not met", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = serve({ '/': page('sk', `<a href="/gdpr">Ochrana osobných údajov</a>${FOOTER_SK}`), '/gdpr': walled }, ['/'])
  expect(await privacyPolicy(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining('firewall answered 200') })
})
