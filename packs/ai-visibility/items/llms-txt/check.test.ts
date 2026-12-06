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
afterAll(() => [good, filler, dead, soft].forEach(s => s.server.stop(true)))

test('parses the name, the summary and the links', () => {
  expect(parseLlms(map('https://a.sk'))).toEqual({
    title: 'Acme Rental',
    summary: 'Car rental in Bratislava, at the airport and in the city.',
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

test('junk: an HTML page at /llms.txt fails', async () => {
  expect(await llmsTxt(soft.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is html, not a Markdown text file') })
})
