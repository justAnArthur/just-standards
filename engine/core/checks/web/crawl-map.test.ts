import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { Crawl } from 'just-standards/schema'
import { setEnv } from '../../env/index.ts'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { noBudget } from '../budget.ts'
import { scan, type ScanOptions } from '../scan.ts'
import { placedOn } from './crawl-map.ts'

/** What the site answers by path: a page's title and links, or an answer of its own. */
type Site = Record<string, { title?: string; links?: string[] } | (() => Response)>
let site: Site = {}
let listed: string[] | undefined
let asked: string[] = []
const html = (title: string, links: string[]) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${links.map(link => `<a href="${link}">x</a>`).join('')}</body></html>`
const server = loopback({
  fetch(request) {
    const { pathname, search, origin } = new URL(request.url)
    asked.push(pathname)
    if (pathname === '/sitemap.xml' && listed) return new Response(`<urlset>${listed.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`)
    const page = site[pathname + search] ?? site[pathname]
    if (typeof page === 'function') return page()
    return page
      ? new Response(html(page.title ?? pathname, page.links ?? []), { headers: { 'content-type': 'text/html' } })
      : new Response('no', { status: 404 })
  },
})
const base = `http://localhost:${server.port}`

let restore = () => {}
beforeAll(() => {
  restore = setEnv({ STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '10' })
})
afterAll(() => {
  restore()
  server.stop(true)
})
beforeEach(() => {
  ;[site, listed, asked] = [{}, undefined, []]
})

const scanned = async (options: ScanOptions = {}) => {
  const { crawl } = await scan(`${base}/`, { budget: noBudget('none'), items: ['seo/titles'], ...options })
  // what it says is what the schema for hosts takes
  return crawl && Crawl.parse(crawl)
}
/** Each page's path, and the path of the page that links to it. */
const tree = (crawl: Crawl | undefined) => Object.fromEntries(crawl!.pages.map(({ url, from }) => [url.slice(base.length), from?.slice(base.length)]))

test('a page hangs on the one with the fewest clicks from the home page, whatever the sitemap lists first; one nothing links to hangs on none', async () => {
  listed = ['/deep', '/lonely']
  site = {
    '/': { links: ['/services', '/about'] },
    '/services': { links: ['/deep', '/'] },
    '/about': { links: ['/team', '/deep'] },
    '/team': { links: ['/deep', '/contact'] },
    '/contact': {},
    '/deep': { links: ['/contact'] },
    '/lonely': { links: ['/'] },
  }
  const crawl = await scanned()
  expect(crawl!.limit).toBe(20)
  expect(crawl!.pages[0]).toEqual({ url: `${base}/`, status: 200, via: 'home', title: '/' })
  expect(tree(crawl)).toEqual({
    '/': undefined,
    '/services': '/',
    '/about': '/',
    '/deep': '/services',
    '/team': '/about',
    '/contact': '/deep',
    '/lonely': undefined,
  })
  expect(crawl!.pages.find(page => page.url === `${base}/lonely`)!.via).toBe('sitemap')
})

test('pages that link only to one another hang on the first of them, in no circle', async () => {
  listed = ['/a', '/b', '/c']
  site = { '/': {}, '/a': { links: ['/b'] }, '/b': { links: ['/c'] }, '/c': { links: ['/a'] } }
  expect(tree(await scanned())).toEqual({ '/': undefined, '/a': undefined, '/b': '/a', '/c': '/b' })
})

test('a page that redirects is one page, with where it ended, and is found by either address', async () => {
  site = {
    '/': { links: ['/old', '/new'] },
    '/old': () => Response.redirect(`${base}/new`, 301),
    '/new': { title: 'New', links: ['/more'] },
    '/more': { links: ['/old/'] },
  }
  const crawl = await scanned()
  const moved = crawl!.pages.filter(page => page.final === `${base}/new` || page.url === `${base}/new`)
  expect(moved).toHaveLength(1)
  expect(moved[0]).toMatchObject({ from: `${base}/`, title: 'New', status: 200 })
  expect(crawl!.pages.find(page => page.url === `${base}/more`)!.from).toBe(moved[0]!.url)
})

test('a home page that refuses us is a list of one, without the title of the firewall’s page', async () => {
  site = { '/': () => new Response(html('Just a moment...', []), { status: 403, headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }) }
  expect(await scanned()).toEqual({ limit: 20, pages: [{ url: `${base}/`, status: 403, via: 'home' }] })
})

test('no crawl was asked for, or the scan’s time ended first: no map, and the result says so by leaving it out', async () => {
  site = { '/': { links: ['/slow'] }, '/slow': {} }
  expect(await scanned({ items: ['security/caa'] })).toBeUndefined()
  site['/slow'] = () => new Response(new ReadableStream({ start: () => {} }), { headers: { 'content-type': 'text/html' } })
  expect(await scanned({ maxSeconds: 1 })).toBeUndefined()
}, 20_000)

test('it asks the site for nothing: a page is asked for once', async () => {
  site = { '/': { links: ['/a', '/b'] }, '/a': { links: ['/b'] }, '/b': {} }
  await scanned()
  for (const path of ['/a', '/b']) expect(asked.filter(one => one === path)).toHaveLength(1)
})

test('long addresses and titles are cut, the same everywhere; no control character, name, password or fragment comes through', async () => {
  const long = `/${'x'.repeat(900)}`
  site = {
    '/': { title: `  Two\n lines\u0000 &amp; ${'t'.repeat(400)}`, links: [`${long}#part`] },
    [long]: { title: `${'a'.repeat(199)}😀`, links: ['/end'] },
    '/end': {},
  }
  const { pages } = (await scanned())!
  expect(pages[0]!.title).toStartWith('Two lines & ttt')
  expect(pages.every(page => (page.title ?? '').length <= 200 && page.url.length <= 500)).toBe(true)
  // no half of a character at the cut
  expect(pages[1]!.title).toBe('a'.repeat(199))
  expect(pages[2]!.from).toBe(pages[1]!.url)
  expect(JSON.stringify(pages)).not.toMatch(/\\u0000|#part/)
})

test('two long addresses that are the same once cut are one page, never a circle', async () => {
  const [a, b] = ['a', 'b'].map(end => `/${'x'.repeat(600)}${end}`) as [string, string]
  site = { '/': { links: [a] }, [a]: { links: [b] }, [b]: { links: [a, '/end'] }, '/end': {} }
  const { pages } = (await scanned())!
  expect(new Set(pages.map(page => page.url)).size).toBe(pages.length)
  expect(pages.every(page => page.from !== page.url)).toBe(true)
})

test('a page with a query is another page: only a link with that query leads to it, and the home page keeps its own', async () => {
  listed = ['/i.php?p=1', '/i.php?p=2', '/?page_id=2']
  site = { '/': { links: ['/i.php?p=1', '/a?from=home'] }, '/i.php?p=1': {}, '/i.php?p=2': {}, '/?page_id=2': {}, '/a': { links: ['/'] } }
  expect(tree(await scanned())).toEqual({ '/': undefined, '/i.php?p=1': '/', '/i.php?p=2': undefined, '/?page_id=2': undefined, '/a': '/' })
})

test('a home page that leads to a page the sitemap lists is that page, once', async () => {
  listed = ['/en', '/en/about']
  site = { '/': () => Response.redirect(`${base}/en`, 302), '/en': { title: 'Acme', links: ['/en/about', '/en'] }, '/en/about': { links: ['/en'] } }
  expect((await scanned())!.pages).toEqual([
    { url: `${base}/`, final: `${base}/en`, status: 200, via: 'home', title: 'Acme' },
    { url: `${base}/en/about`, status: 200, via: 'sitemap', from: `${base}/`, title: '/en/about' },
  ])
})

test('the title is the page’s own, not an icon’s, and no half character comes through', async () => {
  const page = (head: string) => () =>
    new Response(`<!doctype html><html><head>${head}</head><body><svg><title>Menu</title></svg></body></html>`, { headers: { 'content-type': 'text/html' } })
  site = { '/': page('') }
  expect((await scanned())!.pages[0]).not.toHaveProperty('title')
  site = { '/': page('<title>A &#xD83D; B</title>') }
  expect((await scanned())!.pages[0]!.title).toBe('A \uFFFD B')
})

test('a page that is missing with a slash and there without one is two, each with its own links', async () => {
  listed = ['/a/', '/a', '/kid']
  site = { '/': { links: ['/a'] }, '/a/': () => new Response('no', { status: 404 }), '/a': { links: ['/kid'] }, '/kid': {} }
  const crawl = await scanned()
  expect(
    crawl!.pages
      .filter(page => /\/a\/?$/.test(page.url))
      .map(page => page.status)
      .sort(),
  ).toEqual([200, 404])
  expect(tree(crawl)).toMatchObject({ '/a': '/', '/a/': undefined, '/kid': '/a' })
})

test('a finding names its pages as the map has them, each once', async () => {
  listed = ['/en']
  site = { '/': () => Response.redirect(`${base}/en/`, 302), '/en': () => Response.redirect(`${base}/en/`, 301), '/en/': { links: ['/gone'] } }
  const { crawl, results } = await scan(`${base}/`, { budget: noBudget('none'), items: ['seo/internal-links', 'accessibility/viewport'] })
  const of = (item: string) => results.find(result => result.item === item)!
  expect(crawl!.pages.map(page => page.url)).toEqual([`${base}/`, `${base}/gone`])
  expect(of('accessibility/viewport')).toMatchObject({ state: 'fail', pages: [`${base}/`] })
  expect(of('accessibility/viewport')).not.toHaveProperty('pages_total')
  expect(of('seo/internal-links').links).toMatchObject([{ href: `${base}/gone`, pages: [{ url: `${base}/` }], pages_total: 1 }])
})

test('the number of a finding’s pages goes down with those that were twice', () => {
  const urls = new Map([['b', 'a']])
  expect(placedOn({ pages: ['a', 'b', 'c'], pages_total: 30 }, urls)).toEqual({ pages: ['a', 'c'], pages_total: 29 })
  expect(placedOn({ pages: ['a', 'b'] }, urls)).toEqual({ pages: ['a'] })
  expect(placedOn({}, urls)).toEqual({})
})
