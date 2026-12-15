import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import markdown from './check.ts'

const copy =
  'Acme rents cars and vans in Bratislava, at the airport and in the city centre. Every car comes with full insurance, unlimited kilometres and winter tyres from November to March. Book online, pick up the keys at the counter, and return the car with a full tank. Deposits are held on a credit card and released when the car is back.'
const fleet =
  'The fleet has small city cars, family estates, seven-seat vans and cargo vans for moving. Every vehicle is younger than three years, serviced at the dealer, and cleaned between rentals. Child seats and roof boxes can be added when you book.'
const page = (title: string, text: string, head = '') =>
  html(`<title>${title}</title>${head}`, `<nav><a href="/">Home</a><a href="/fleet">Fleet</a></nav><main><h1>${title}</h1><p>${text}</p></main>`)
const md = (title: string, text: string) => `# ${title}\n\n${text}\n`
const markdownResponse = (body: string, vary = 'Accept') => new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8', vary } })
/** A route that answers Markdown to Accept: text/markdown, and HTML otherwise. */
const negotiated =
  (title: string, text: string, vary = 'Accept') =>
  (_: string, request: Request) =>
    /text\/markdown/.test(request.headers.get('accept') ?? '') ? markdownResponse(md(title, text), vary) : page(title, text)

const good = site({ '/': negotiated('Acme', copy), '/fleet': negotiated('Fleet', fleet) })
// llmstxt.org's convention: a rel="alternate" link, and the page's URL with .md
const linked = site({
  '/': page('Acme', copy, '<link rel="alternate" type="text/markdown" href="/index.md">'),
  '/index.md': () => markdownResponse(md('Acme', copy)),
  '/fleet': page('Fleet', fleet),
  '/fleet.md': () => new Response(md('Fleet', fleet), { headers: { 'content-type': 'text/plain' } }),
})
// the cheapest hacks: one stub for every page, HTML under a Markdown type, and negotiation that forgets Vary
const stub = site({
  '/': (_: string, request: Request) =>
    /text\/markdown/.test(request.headers.get('accept') ?? '') ? markdownResponse('# Acme\n\nWelcome to Acme.') : page('Acme', copy),
  '/fleet': page('Fleet', fleet),
})
const lies = site({
  '/': page('Acme', copy, '<link rel="alternate" type="text/markdown" href="/index.md">'),
  '/index.md': () => new Response(page('Acme', copy), { headers: { 'content-type': 'text/markdown' } }),
})
// a short page under a long menu and footer: its Markdown has all it says, and leaves the site's furniture out
const brief = 'Roof boxes for estates and vans, rented by the week or by the weekend.'
const menu = 'About us, careers, press, investors, contact, privacy, cookies and imprint'
const framed = (main: string) =>
  html(
    `<title>Roof boxes</title>`,
    `<a href="#main">Skip to content</a><header><nav><a href="/">Home</a> ${menu}</nav></header>${main}<footer><p>${copy}</p></footer>`,
  )
const shortPage = (markdown: string, main = `<main><header><h1>Roof boxes</h1></header><p>${brief}</p></main>`) =>
  site({
    '/': (_: string, request: Request) => (/text\/markdown/.test(request.headers.get('accept') ?? '') ? markdownResponse(markdown) : framed(main)),
  })
const short = shortPage(md('Roof boxes', brief))
const voidMain = shortPage(md('Roof boxes', brief), `<img role="main" src="/a.png" alt=""><main><h1>Roof boxes</h1><p>${brief}</p></main>`)
// the cheapest hacks on it: a heading alone, the menu's words for every page, an app's shell with a loading message,
// and a page without <main> whose text is in an article's own header
const shortStubs = [
  shortPage('# Roof\n'),
  shortPage(md('Home', menu)),
  shortPage('# Loading\n', '<main><div id="root">Loading, please wait</div></main>'),
  shortPage('# Loading\n', '<main></main>'),
  shortPage('# Roof boxes rented weekly\n', `<main><main><p>${brief}</p></main><p>${copy}</p></main>`),
  shortPage('# Roof boxes rented weekly\n', `<article><header>${copy}</header><p>${brief}</p></article>`),
]
const unvaried = site({ '/': negotiated('Acme', copy, 'Accept-Encoding') })
const none = site({ '/': page('Acme', copy), '/fleet': page('Fleet', fleet) })
afterAll(() => [good, linked, stub, lies, short, voidMain, ...shortStubs, unvaried, none].forEach(s => s.server.stop(true)))

test('Markdown by content negotiation, with Vary: Accept, passes', async () => {
  const outcome = await markdown(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('/ (negotiated), /fleet (negotiated)')
})

test('Markdown advertised with rel="alternate", or at the page URL with .md, passes', async () => {
  const outcome = await markdown(linked.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('/ (advertised), /fleet (.md)')
})

test('junk: a stub, HTML served as Markdown, and negotiation without Vary: Accept fail', async () => {
  expect((await markdown(stub.ctx())).evidence).toContain("/'s Markdown (negotiated) carries 1 of the page's")
  expect((await markdown(lies.ctx())).evidence).toContain("/'s Markdown (advertised, /index.md) is HTML, not Markdown")
  expect((await markdown(unvaried.ctx())).evidence).toContain('without Vary: Accept, so a cache may serve it to browsers')
})

test("a short page's Markdown is held to what the page itself says, not to its menu and footer", async () => {
  expect((await markdown(short.ctx())).state).toBe('pass')
  expect((await markdown(voidMain.ctx())).state).toBe('pass')
})

test("junk: a short page's stub, the menu as Markdown, and an app's shell fail", async () => {
  for (const junk of shortStubs) expect((await markdown(junk.ctx())).evidence).toContain('a stub, not the page')
})

test('no Markdown version of the home page fails', async () => {
  const outcome = await markdown(none.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/ has no Markdown version')
})
