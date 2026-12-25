// A page or file the host refuses the checker (a status of refusal, or a challenge under a 200) is never read as the
// site's own: a check whose verdict could depend on it couldn't measure, `refused`.
import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, type Outcome } from 'just-standards/sdk'
import { readPages } from 'just-standards/sdk/links'
import { fakeJudge } from 'just-standards/sdk/testing/judge'
import { html, site } from 'just-standards/sdk/testing/web'
import answers from './ai-visibility/items/answers/check.ts'
import llmsTxt from './ai-visibility/items/llms-txt/check.ts'
import markdown from './ai-visibility/items/markdown/check.ts'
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
