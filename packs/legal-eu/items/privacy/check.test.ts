import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import privacyPolicy from './check.ts'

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
