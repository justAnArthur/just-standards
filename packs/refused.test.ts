// A page or file the host refuses the checker (a status of refusal, or a challenge under a 200) is never read as the
// site's own: a check whose verdict could depend on it couldn't measure, `refused`.
import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, type Outcome } from 'just-standards/sdk'
import { answering, legalPages, reachable, readPages } from 'just-standards/sdk/links'
import { ld } from 'just-standards/sdk/testing/places'
import { fakeJudge } from 'just-standards/sdk/testing/judge'
import { html, site } from 'just-standards/sdk/testing/web'
import answers from './ai-visibility/items/answers/check.ts'
import llmsTxt from './ai-visibility/items/llms-txt/check.ts'
import markdown from './ai-visibility/items/markdown/check.ts'
import facts from './content/items/facts/check.ts'
import localesReachable from './i18n/items/locales-reachable/check.ts'
import unknownLocale from './i18n/items/unknown-locale/check.ts'
import locationPages from './local-business/items/location-pages/check.ts'
import mapLink from './local-business/items/map-link/check.ts'
import notFound from './content/items/not-found/check.ts'
import icons from './brand/items/icons/check.ts'
import manifest from './brand/items/manifest/check.ts'
import brokenImages from './content/items/broken-images/check.ts'
import contactReachable from './content/items/contact-reachable/check.ts'
import hreflang from './i18n/items/hreflang/check.ts'
import dispute from './lawful-de/items/dispute-resolution/check.ts'
import company from './lawful-eu/items/company/check.ts'
import adr from './lawful-sk/items/adr/check.ts'
import locationsSchema from './local-business/items/locations-schema/check.ts'
import promoFreshness from './content/items/promo-freshness/check.ts'
import cookieFlags from './security/items/cookie-flags/check.ts'
import exposedFiles from './security/items/exposed-files/check.ts'
import canonicalSelf from './seo/items/canonical-self/check.ts'
import sitemap from './seo/items/sitemap/check.ts'
import ogTags from './sharing/items/og-tags/check.ts'

const servers: { stop(force: boolean): void }[] = []
afterAll(() => {
  for (const server of servers) server.stop(true)
})
const serve = (routes: Parameters<typeof site>[0], sitemap?: string[]) => {
  const fixture = site(routes, sitemap)
  servers.push(fixture.server)
  return fixture
}
const itemOf = async (path: string) =>
  ({ ...Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/${path}/item.yml`).text())), dir: `${import.meta.dir}/${path}` }) as LoadedItem

const CHALLENGE = { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }
const walled = () => new Response(html('<title>Just a moment</title>', '<h1>Checking your browser</h1>'), { headers: CHALLENGE })
const answer = (body: string, headers: Record<string, string> = {}) => new Response(body, { headers: { 'content-type': 'text/html', ...headers } })
const unread = (outcome: Outcome) => expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })

test('readPages names the pages refused, and gives the others', async () => {
  const fixture = serve({ '/': html('', 'Hi'), '/a': walled, '/b': () => new Response('no', { status: 403 }) })
  const read = await readPages(['/', '/a', '/b', '/gone'].map(path => `${fixture.url}${path}`))
  expect(read.pages.map(page => page.url)).toEqual([`${fixture.url}/`])
  expect(read.refused).toHaveLength(2)
})

const legal = serve({
  '/': html('<title>Acme</title>', `<p>${'We rent cars in the city. '.repeat(20)}</p><a href="/vop">VOP obchodné podmienky AGB</a>`),
  '/vop': walled,
})

test('a law check never says not met about a page it was refused, nor lists it as read', async () => {
  const judge = await fakeJudge({ state: 'fail', evidence: 'x', quote: '' })
  try {
    for (const check of [company, adr, dispute]) {
      const outcome = await check(legal.ctx('/', await itemOf('lawful-eu/items/company')))
      unread(outcome)
      expect(outcome.evidence).toContain('/vop')
      expect(outcome.evidence).not.toMatch(/\(read [^)]*\/vop/)
    }
  } finally {
    await judge.done()
  }
}, 30_000)

test('answers: a refused FAQ is not one the answers are missing from', async () => {
  const fixture = serve({ '/': html('', '<a href="/faq">FAQ</a>'), '/faq': () => new Response('no', { status: 403 }) })
  unread(await answers(fixture.ctx('/', await itemOf('ai-visibility/items/answers'))))
})

test('a survey page that was refused is not one missing its facts', async () => {
  const fixture = serve({ '/': html('', '<a href="/kontakt">Kontakt</a>'), '/kontakt': walled })
  unread(await locationsSchema(fixture.ctx()))
})

test('contact-reachable: a refused contact page is not one without a way to reach the business', async () => {
  const fixture = serve({ '/': html('', '<a href="/contact">Contact</a>'), '/contact': () => new Response('no', { status: 403 }) }, ['/'])
  unread(await contactReachable(fixture.ctx('/', await itemOf('content/items/contact-reachable'))))
})

test('canonical-self: a canonical the host refuses is not another page', async () => {
  const fixture = serve({ '/': o => html(`<link rel="canonical" href="${o}/other">`), '/other': walled }, ['/'])
  unread(await canonicalSelf(fixture.ctx()))
})

test('og-tags: an og:url the host refuses is not another page', async () => {
  const fixture = serve(
    {
      '/': o => html(`<meta property="og:title" content="Acme"><meta property="og:type" content="website"><meta property="og:url" content="${o}/other">`),
      '/other': walled,
    },
    ['/'],
  )
  unread(await ogTags(fixture.ctx('/', await itemOf('sharing/items/og-tags'))))
})

test('markdown: a refused twin is not a broken one', async () => {
  const fixture = serve({ '/': html('<link rel="alternate" type="text/markdown" href="/index.md">', 'Hi'), '/index.md': walled }, ['/'])
  unread(await markdown(fixture.ctx('/', await itemOf('ai-visibility/items/markdown'))))
})

test('llms-txt: a refused llms.txt is couldn’t measure, and a refused link is not one that answers', async () => {
  const shut = serve({ '/': html('', 'Hi'), '/llms.txt': walled })
  unread(await llmsTxt(shut.ctx()))
  const linked = serve({
    '/': html('<title>Acme</title>', '<h1>Acme</h1>'),
    '/llms.txt': o =>
      new Response(
        `# Acme\n\n> Car rental in Bratislava, at the airport and in the city.\n\n## Pages\n- [Fleet](${o}/a)\n- [Prices](${o}/b)\n- [Terms](${o}/c)\n`,
        {
          headers: { 'content-type': 'text/plain' },
        },
      ),
    '/a': html('<title>A</title>', 'a'),
    '/b': html('<title>B</title>', 'b'),
    '/c': walled,
  })
  unread(await llmsTxt(linked.ctx()))
})

test('icons and manifest: a refused icon or manifest is couldn’t measure, refused', async () => {
  const fixture = serve({
    '/': html('<link rel="icon" href="/favicon.png"><link rel="apple-touch-icon" href="/favicon.png"><link rel="manifest" href="/site.webmanifest">'),
    '/favicon.png': walled,
    '/site.webmanifest': walled,
  })
  unread(await icons(fixture.ctx()))
  unread(await manifest(fixture.ctx()))
})

test('exposed-files: a challenge under a 200 is not a file that is not served', async () => {
  const fixture = serve({ '/': html('', 'Hi'), '/.env': walled, '/.git/config': walled })
  const outcome = await exposedFiles(fixture.ctx())
  unread(outcome)
  expect(outcome.evidence).toContain('/.env (200)')
})

test('cookie-flags: a refused login page is not one that sets no cookie', async () => {
  const fixture = serve({ '/': html('', '<a href="/login">Login</a>'), '/login': () => new Response('no', { status: 403 }) })
  unread(await cookieFlags(fixture.ctx()))
})

test('hreflang: a refused sitemap is not a sitemap without alternates', async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`)
      if (pathname === '/sitemap.xml') return walled()
      if (pathname === '/') return answer(html('<title>Domov</title>', '<a href="/en" hreflang="en">English</a>', 'sk'))
      if (pathname === '/en') return answer(html('<title>Home</title>', '<a href="/" hreflang="sk">Slovensky</a>'))
      return new Response('nope', { status: 404 })
    },
  })
  servers.push(server)
  unread(await hreflang({ ...serve({}).ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } }))
})

test('promo-freshness: a refused offer page is not one read', async () => {
  const fixture = serve({
    '/': html('', '<a href="/offers">Offers</a>'),
    '/offers': () => answer(html('', 'Black Friday 2020'), { 'cf-mitigated': 'challenge' }),
  })
  // what the challenge says is not the business's offer
  unread(await promoFreshness(fixture.ctx('/', await itemOf('content/items/promo-freshness'))))
})

test('sitemap: a refused robots.txt is not one that disallows nothing', async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response('no', { status: 403 })
      if (pathname === '/sitemap.xml')
        return new Response(`<urlset><url><loc>${origin}/</loc></url></urlset>`, { headers: { 'content-type': 'application/xml' } })
      return pathname === '/' ? answer(html('', 'Hi')) : new Response('nope', { status: 404 })
    },
  })
  servers.push(server)
  unread(await sitemap({ ...serve({}).ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } }))
})

test('broken-images: a refused image is not a broken one', async () => {
  const fixture = serve({ '/': html('', '<img src="/a.png">'), '/a.png': () => new Response('no', { status: 403 }) }, ['/'])
  unread(await brokenImages(fixture.ctx()))
})

const no = () => new Response('no', { status: 403 })
const failed = (outcome: Outcome, said: string) => {
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(said)
}

test('company: a VAT number wrong on the home page stays not met beside a refused page, and only what is wrong is named', async () => {
  const fixture = serve({
    '/': html('<title>Acme</title>', `<p>${'We rent cars in the city. '.repeat(20)}</p><p>VAT ID: DE1234567</p><a href="/agb">AGB</a>`),
    '/agb': no,
  })
  const outcome = await company(fixture.ctx('/', await itemOf('lawful-eu/items/company')))
  failed(outcome, 'VAT number DE1234567')
  expect(outcome.evidence).not.toContain('no e-mail')
})

const address = { '@type': 'PostalAddress', streetAddress: 'Hafenstraße 1', postalCode: '20095', addressLocality: 'Hamburg', addressCountry: 'DE' }
const branch = (origin: string, name: string, path: string) => ({ '@type': 'AutoRental', name, url: `${origin}${path}`, address })
const branchPage = html('', '<p>Hafenstraße 1, 20095 Hamburg</p><p>Monday – Friday 08:00 – 18:00</p>')
const shop = (pages: Parameters<typeof site>[0] = {}) =>
  serve({
    '/': o => html(ld(branch(o, 'Hamburg', '/hamburg')), '<p>Hamburg</p><a href="/kontakt">Kontakt</a>'),
    '/hamburg': branchPage,
    '/kontakt': no,
    ...pages,
  })

test('locations-schema and map-link: a refused contact page never hides what a read page lacks', async () => {
  const fixture = shop()
  failed(await locationsSchema(fixture.ctx()), 'lacks telephone')
  failed(await mapLink(fixture.ctx()), 'has no map link')
})

test('location-pages is met when each location’s page was read, whatever other page was refused', async () => {
  expect((await locationPages(shop().ctx())).state).toBe('pass')
})

test('contact-reachable: a refused contact page never hides a number that is no tel: link', async () => {
  const footer = '<footer><a href="/kontakt">Kontakt</a></footer>'
  const fixture = serve({ '/': html('', `<p>+421 900 200 200</p>${footer}`), '/other': html('', footer), '/kontakt': no }, ['/', '/other'])
  failed(await contactReachable(fixture.ctx('/', await itemOf('content/items/contact-reachable'))), 'is written out but not a tel: link')
})

test('broken-images: a refused image never hides a missing one', async () => {
  const fixture = serve({ '/': html('', '<img src="/a.png"><img src="/gone.png">'), '/a.png': no }, ['/'])
  failed(await brokenImages(fixture.ctx()), 'gone.png answered 404')
})

test('locales-reachable: a refused locale home never hides a broken one', async () => {
  const fixture = serve({ '/': html('', '<a href="/sk" hreflang="sk">SK</a><a href="/de" hreflang="de">DE</a>', 'en'), '/sk': no })
  failed(await localesReachable(fixture.ctx()), '/de')
})

test('facts asks no judge when a page it reads was refused', async () => {
  const judge = await fakeJudge({ state: 'fail', evidence: 'x', quote: '' })
  try {
    const fixture = serve({ '/': html('', '<p>info@acme.sk</p><a href="/kontakt">Kontakt</a>'), '/kontakt': no })
    unread(await facts(fixture.ctx('/', await itemOf('content/items/facts'))))
    await expect(judge.prompt()).rejects.toThrow()
  } finally {
    await judge.done()
  }
})

test('reachable and answering leave out a challenge answered with 200', async () => {
  const fixture = serve({ '/': html('', '<a href="/terms">Terms</a>'), '/terms': walled })
  expect(await reachable([`${fixture.url}/`, `${fixture.url}/terms`])).toEqual([`${fixture.url}/`])
  const found = await legalPages(`${fixture.url}/`)
  expect(await answering(found!, ['terms'])).toEqual([`${fixture.url}/`])
})

test('a 403 for an address that does not exist says a 404 would be right', async () => {
  const fixture = serve({ '/': html('', '<a href="/sk" hreflang="sk">SK</a>', 'en'), '/sk': html('', '', 'sk') })
  const shut = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/') return answer(html('', '<a href="/sk" hreflang="sk">SK</a>', 'en'))
      return pathname === '/sk' ? answer(html('', '', 'sk')) : no()
    },
  })
  servers.push(shut)
  const at = { ...fixture.ctx(), asset: { id: 'site', kind: 'website' as const, url: `http://localhost:${shut.port}` } }
  for (const check of [notFound, unknownLocale, llmsTxt]) expect((await check(at)).evidence).toContain('404 would be right')
  expect((await markdown({ ...at, item: await itemOf('ai-visibility/items/markdown') })).evidence).toContain('404 would be right')
})

test('sitemap: a refused robots.txt never hides what is wrong in the sitemap', async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return no()
      if (pathname === '/sitemap.xml')
        return new Response(`<urlset><url><loc>${origin}/</loc></url><url><loc>https://other.test/a</loc></url></urlset>`, {
          headers: { 'content-type': 'application/xml' },
        })
      return pathname === '/' ? answer(html('', 'Hi')) : new Response('nope', { status: 404 })
    },
  })
  servers.push(server)
  failed(await sitemap({ ...serve({}).ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } }), 'on another host')
})
