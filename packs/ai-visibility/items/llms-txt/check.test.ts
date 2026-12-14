import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import llmsTxt, { parseLlms } from './check.ts'

const text = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
const home = html(
  '<title>Acme Rental</title>',
  '<header><nav><a href="/fleet">Fleet</a><a href="/prices">Prices</a><a href="/contact">Contact</a></nav></header><h1>Acme</h1>',
)
const pages = { '/': home, '/fleet': html('', '<h1>Fleet</h1>'), '/prices': html('', '<h1>Prices</h1>'), '/contact': html('', '<h1>Contact</h1>') }
const map = (origin: string) => `# Acme Rental

> Car rental in Bratislava, at the airport and in the city.

## Pages
- [Fleet](${origin}/fleet): the cars and vans
- [Prices](/prices): daily prices and deposits
- [Contact](/contact): phones, addresses and hours
`
const good = site({ ...pages, '/llms.txt': origin => new Response(map(origin), { headers: { 'content-type': 'text/plain' } }) })
// the cheapest hacks: a "# x" with a hundred characters of filler; a map whose links lead nowhere; the router's page at /llms.txt
const filler = site({ ...pages, '/llms.txt': text(`# x\n\n${'This site is great and has many useful pages for everyone. '.repeat(3)}`) })
const dead = site({
  ...pages,
  '/llms.txt': text('# Acme Rental\n\n- [Cars](/cars)\n- [Offers](/offers)\n- [Fleet](/fleet)\n- [Blog](https://elsewhere.example/blog)\n'),
})
const soft = site({ ...pages, '/llms.txt': html('<title>Acme Rental</title>', '<h1># Acme Rental</h1>') })
// v2.1: relative links resolve against a Base URL line (here /en/, while the file sits at the root), and point
// at the pages' markdown twins
const md = (title: string) => () => new Response(`# ${title}\n\nAbout ${title.toLowerCase()} at Acme.`, { headers: { 'content-type': 'text/markdown' } })
const enHome = html(
  '<title>Acme Rental</title>',
  '<header><nav><a href="/en/fleet">Fleet</a><a href="/en/prices">Prices</a><a href="/en/contact">Contact</a></nav></header><h1>Acme</h1>',
)
const twins = site({
  '/': enHome,
  '/en/fleet.md': md('Fleet'),
  '/en/prices.md': md('Prices'),
  '/en/contact.md': md('Contact'),
  '/llms.txt': origin =>
    new Response(
      `# Acme Rental\n\n> Car rental in Bratislava.\n\nBase URL: ${origin}/en\n\n## Pages\n\n- [Fleet](fleet.md)\n- [Prices](prices.md)\n- [Contact](contact.md)\n`,
      {
        headers: { 'content-type': 'text/plain' },
      },
    ),
})
// a single-page app that answers its home page for every path: every link "answers 200"
const spa = Bun.serve({
  port: 0,
  fetch(request) {
    const { origin, pathname } = new URL(request.url)
    if (pathname === '/llms.txt') return new Response(map(origin), { headers: { 'content-type': 'text/plain' } })
    return new Response(home, { headers: { 'content-type': 'text/html' } })
  },
})
afterAll(() => {
  for (const s of [good, filler, dead, soft, twins]) s.server.stop(true)
  spa.stop(true)
})

test('parses the name, the summary, the Base URL line and the links', () => {
  expect(parseLlms(map('https://a.sk'))).toEqual({
    title: 'Acme Rental',
    summary: 'Car rental in Bratislava, at the airport and in the city.',
    base: undefined,
    links: [
      { text: 'Fleet', href: 'https://a.sk/fleet' },
      { text: 'Prices', href: '/prices' },
      { text: 'Contact', href: '/contact' },
    ],
  })
})

test('a map that names the site and links its sections, all answering, passes', async () => {
  expect(await llmsTxt(good.ctx())).toMatchObject({ state: 'pass' })
})

test('junk: "# x" and a hundred characters of filler fail', async () => {
  const outcome = await llmsTxt(filler.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`its heading "x" doesn't name the site`)
  expect(outcome.evidence).toContain("it links 0 of the site's pages")
})

test('junk: links that 404, and the sections left out, fail', async () => {
  const outcome = await llmsTxt(dead.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("2 of its links don't answer: /cars answers 404, /offers answers 404")
  expect(outcome.evidence).toContain('it links 1 of the 3 sections')
})

test('relative links resolve against the Base URL line; links to markdown twins cover their pages', async () => {
  const outcome = await llmsTxt(twins.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain("3 links to the site's pages, all answering; it links 3 of the 3 sections")
  expect(parseLlms('# A\n\nBase URL: https://a.sk/docs\n\n## B\n- [x](x.md)').base).toBe('https://a.sk/docs/')
})

test('junk: links a catch-all route answers with the home page fail, though each answers 200', async () => {
  const outcome = await llmsTxt({ ...good.ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${spa.port}` } })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/fleet answers the home page')
})

test('junk: a file past 100,000 characters fails: agents cut it there', async () => {
  const huge = site({
    ...pages,
    '/llms.txt': origin => new Response(`${map(origin)}\n${'Filler line of no use. '.repeat(5000)}`, { headers: { 'content-type': 'text/plain' } }),
  })
  const outcome = await llmsTxt(huge.ctx())
  huge.server.stop(true)
  expect(outcome.evidence).toContain('over 100000: agents cut it there')
})

test('junk: an HTML page at /llms.txt fails', async () => {
  expect(await llmsTxt(soft.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is html, not a Markdown text file') })
})

// docs under /docs/, and one llms.txt at the root that covers them: the spec has an agent use the most specific file
const docsHome = html(
  '<title>Acme Rental</title>',
  '<header><nav><a href="/docs/fleet">Fleet</a><a href="/docs/prices">Prices</a><a href="/docs/contact">Contact</a></nav></header><h1>Docs</h1>',
)
const rootMap = (origin: string) =>
  `# Acme Rental\n\n> Car rental docs.\n\n- [Fleet](${origin}/docs/fleet): the cars\n- [Prices](${origin}/docs/prices): the prices\n- [Contact](${origin}/docs/contact): the phones\n`
const docs = site({
  '/': home,
  '/docs/': docsHome,
  '/docs/fleet': html('', '<h1>Fleet</h1>'),
  '/docs/prices': html('', '<h1>Prices</h1>'),
  '/docs/contact': html('', '<h1>Contact</h1>'),
  '/llms.txt': origin => new Response(rootMap(origin), { headers: { 'content-type': 'text/plain' } }),
})
afterAll(() => docs.server.stop(true))

test("an asset under a path with no llms.txt of its own is covered by its parent's: the most specific file applies", async () => {
  const outcome = await llmsTxt(docs.ctx('/docs/'))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('/llms.txt')
})
