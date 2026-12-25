// What a scan says of a site whose host refuses the checker, row by row of `answerOf`: nothing is met or not met that needed
// a page the checker wasn't given, except whether automated readers get in (ai-visibility/reachable).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { setEnv } from '../env/index.ts'
import { browserAvailable } from 'just-standards/sdk/testing/browser'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { BUNDLED_PACKS, loadPacks, type Result } from '../workspace/index.ts'
import { noBudget } from './budget.ts'
import { checker, crawl, get, sampled, sameForUa, withChecker } from './index.ts'
import { scan } from './scan.ts'

const hasBrowser = await browserAvailable('refusals')
const packs = await loadPacks([BUNDLED_PACKS])

/** What reads pages through each of the ways there are: the crawl, the single-URL checks, the SDK's readers, the browser. */
const ITEMS = [
  'ai-visibility/reachable',
  'ai-visibility/markdown',
  'content/not-found',
  'lawful-eu/terms',
  'performance/redirects',
  'performance/static-cache',
  'performance/ttfb',
  'security/cors',
  'security/csp',
  'security/hardening-headers',
  'security/headers',
  'security/security-txt',
  'seo/canonical-host',
  'seo/indexable',
  'seo/internal-links',
  'seo/robots',
  'seo/sitemap',
  'seo/titles',
  'sharing/og-tags',
  'accessibility/contrast',
  'content/no-console-errors',
]
const BROWSER = ['ai-visibility/reachable', 'accessibility/contrast', 'content/no-console-errors']
const REACHABLE = 'ai-visibility/reachable'

const PAGES = ['/', '/fleet', '/contact']
type Site = (path: string, request: Request, origin: string) => Response
const typed = (body: string, type: string, headers: Record<string, string> = {}) => new Response(body, { headers: { 'content-type': type, ...headers } })

const shop: Site = (path, _, origin) => {
  if (path === '/robots.txt') return typed(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`, 'text/plain')
  if (path === '/sitemap.xml') return typed(`<urlset>${PAGES.map(page => `<url><loc>${origin}${page}</loc></url>`).join('')}</urlset>`, 'application/xml')
  if (path === '/nu') return Response.json({ messages: [] })
  if (path === '/dns') return Response.json({ Status: 0, Answer: [] })
  if (!PAGES.includes(path)) return new Response('not found', { status: 404 })
  return typed(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Car hire ${path} · Acme</title><meta name="description" content="Book a car in Bratislava in a minute, pick it up in town.">
<link rel="canonical" href="${origin}${path}"></head><body><header><nav>${PAGES.map(to => `<a href="${to}">page ${to}</a>`).join(' ')}</nav></header>
<main><h1>Car hire ${path}</h1><p>${'Book a car in Bratislava in a minute, pick it up in town and bring it back when you are done. '.repeat(8)}</p>
<form><label>Name <input name="name"></label><button>Book</button></form></main></body></html>`,
    'text/html; charset=utf-8',
    { 'x-content-type-options': 'nosniff' },
  )
}

const fromBrowser = (request: Request) => request.headers.has('sec-fetch-mode')
const refusal = (status: number, headers: Record<string, string> = {}) => new Response('no', { status, headers: { 'content-type': 'text/html', ...headers } })
/** Every answer of the site is `status`, to the readers `to` names. */
const answers =
  (status: number, to: (path: string, request: Request) => boolean = () => true): Site =>
  (path, request, origin) =>
    path !== '/nu' && path !== '/dns' && to(path, request) ? refusal(status) : shop(path, request, origin)

let answer: Site = shop
const server = loopback({
  idleTimeout: 60,
  fetch(request) {
    const { pathname, origin } = new URL(request.url)
    return answer(pathname, request, origin)
  },
})
const url = `http://localhost:${server.port}/`

let restore = () => {}
beforeAll(() => {
  restore = setEnv({
    STANDARDS_SITE_GAP_MS: '0',
    STANDARDS_RETRY_MS: '10',
    STANDARDS_NU_URL: `${url}nu`,
    STANDARDS_NU_GAP_MS: '0',
    STANDARDS_DOH_URL: `${url}dns`,
  })
})
afterAll(() => {
  restore()
  server.stop(true)
})

async function scanned(site: Site) {
  answer = site
  const { results } = await scan(url, { packs, budget: noBudget('none'), items: ITEMS })
  return Object.fromEntries(results.map(result => [result.item, result])) as Record<string, Result>
}

const stateOf = ({ state, reason }: Result) => (reason ? `${state} ${reason}` : state)
/** Each item's state and reason, those of `except` left out. */
const statesOf = (results: Record<string, Result>, except: string[] = []) =>
  Object.fromEntries(Object.values(results).flatMap(result => (except.includes(result.item) ? [] : [[result.item, stateOf(result)]])))
const all = (state: string, except = [REACHABLE]) => Object.fromEntries(ITEMS.flatMap(item => (except.includes(item) ? [] : [[item, state]])))

describe.skipIf(!hasBrowser)('a host that refuses the checker', () => {
  let served: Record<string, Result> = {}
  beforeAll(async () => {
    served = await scanned(shop)
  }, 120_000)

  test('served, the same items are measured', () => {
    expect(Object.values(served).filter(result => result.state === 'error')).toEqual([])
    expect(served[REACHABLE]!.state).toBe('pass')
    expect(served[REACHABLE]!.answer).toBeUndefined()
  })

  test.each([401, 403, 429, 454, 455, 466, 405, 406])(
    "%i to every request is couldn't measure, and reachable says it is a refusal",
    async status => {
      const results = await scanned(answers(status))
      expect(statesOf(results, [REACHABLE])).toEqual(all('error refused'))
      // a rate limit is a busy moment, not a wall
      if (status === 429) return expect(results[REACHABLE]).toMatchObject({ state: 'error', reason: 'refused' })
      expect(results[REACHABLE]).toMatchObject({ state: 'fail', answer: { status, refusal: true } })
      expect(results[REACHABLE]!.evidence).toContain(String(status))
    },
    120_000,
  )

  test.each([400, 402, 451])(
    "%i to every request is couldn't measure, unavailable, and a home page reachable finds broken",
    async status => {
      const results = await scanned(answers(status))
      // robots.txt and security.txt need no page: each is judged by its own answer
      const files = ['seo/robots', 'security/security-txt']
      expect(statesOf(results, [REACHABLE, ...files])).toEqual(all('error unavailable', [REACHABLE, ...files]))
      expect(files.map(item => results[item]!.state)).toEqual(['pass', 'fail'])
      expect(results[REACHABLE]).toMatchObject({ state: 'fail', answer: { status, refusal: false } })
      expect(results[REACHABLE]!.evidence).toContain(`the home page answers ${status}`)
    },
    120_000,
  )

  // robots.txt answering a server error is a finding about that file itself, which needs no page
  test('503 to every request is unavailable, not a refusal', async () => {
    const results = await scanned(answers(503))
    expect(statesOf(results, [REACHABLE, 'seo/robots'])).toEqual(all('error unavailable', [REACHABLE, 'seo/robots']))
    expect(results['seo/robots']!.state).toBe('fail')
    expect(stateOf(results[REACHABLE]!)).toBe('error unavailable')
  }, 120_000)

  test('466 to the plain reader alone: what the browser read is measured, the rest is not', async () => {
    const results = await scanned(answers(466, (_, request) => !fromBrowser(request)))
    expect(statesOf(results, BROWSER)).toEqual(all('error refused', BROWSER))
    for (const item of BROWSER.filter(item => item !== REACHABLE)) expect(stateOf(results[item]!)).toBe(stateOf(served[item]!))
    expect(results[REACHABLE]).toMatchObject({ state: 'manual', answer: { status: 466, refusal: true } })
  }, 120_000)

  test('466 to the browser alone: what the plain reader read is measured, the rest is not', async () => {
    const results = await scanned(answers(466, (_, request) => fromBrowser(request)))
    expect(statesOf(results, BROWSER)).toEqual(statesOf(served, BROWSER))
    for (const item of BROWSER.filter(item => item !== REACHABLE)) expect(stateOf(results[item]!)).toBe('error refused')
    expect(results[REACHABLE]).toMatchObject({ state: 'manual', answer: { status: 466, refusal: true } })
  }, 120_000)

  test('a home page that is not there is not met for reachable, and unavailable to what needs a page', async () => {
    const results = await scanned(answers(404, path => path === '/'))
    expect(results[REACHABLE]!.state).toBe('fail')
    for (const item of ['accessibility/contrast', 'seo/canonical-host', 'performance/ttfb']) expect(stateOf(results[item]!)).toBe('error unavailable')
    expect(results[REACHABLE]!.answer).toEqual({ status: 404, refusal: false })
  }, 120_000)

  test.each([466, 403])(
    '%i on an inner page alone leaves it out, named, and fails nothing',
    async status => {
      const results = await scanned(answers(status, path => path === '/fleet'))
      const failed = (from: Record<string, Result>) => Object.values(from).flatMap(result => (result.state === 'fail' ? [result.item] : []))
      expect(failed(results).filter(item => !failed(served).includes(item))).toEqual([])
      for (const item of ['seo/titles', 'seo/indexable']) {
        expect(stateOf(results[item]!)).toBe('error refused')
        expect(results[item]!.evidence).toContain(`/fleet (${status})`)
      }
    },
    120_000,
  )

  // 405 and 406 also come from mistakes in a site's own code, as 400 does: on an inner page they are findings
  test.each([400, 405, 406, 451])(
    "%i on an inner page alone is a broken link, the page's own answer",
    async status => {
      const results = await scanned(answers(status, path => path === '/fleet'))
      expect(results['seo/internal-links']!.state).toBe('fail')
      expect(results['seo/internal-links']!.evidence).toContain(`/fleet → ${status}`)
    },
    120_000,
  )

  test("451 to a crawled page's cloaking probe on a site that let the checker in is no refusal", async () => {
    answer = answers(451, path => path === '/fleet')
    expect(await sameForUa(['oai-searchbot'], `${url}fleet`, url)).toBeUndefined()
  })

  // under a home page that was refused, every page and file of the site is read by the wide rule
  test.each([405, 406])(
    "%i on a site's files once its home page is refused is a refusal too",
    async status => {
      const results = await scanned((path, request, origin) => (path === '/' ? refusal(466) : answers(status, at => at.includes('.'))(path, request, origin)))
      for (const item of ['security/security-txt', 'seo/robots']) expect(stateOf(results[item]!)).toBe('error refused')
    },
    120_000,
  )
})

test('every request carries the checker’s name, a browser’s and a crawler’s after their own', async () => {
  const sent: string[] = []
  answer = (path, request, origin) => {
    if (path !== '/dns' && path !== '/nu') sent.push(request.headers.get('user-agent') ?? '')
    return shop(path, request, origin)
  }
  await get(url, { cache: 'no-store' })
  await get(url, { cache: 'no-store', headers: { 'user-agent': withChecker('Googlebot/2.1') } })
  expect(sent).toEqual([checker(), `Googlebot/2.1; ${checker()}`])
  expect(checker()).toBe('just-standards (+https://github.com/justAnArthur/just-standards/blob/main/CHECKER.md)')

  const restoreName = setEnv({ STANDARDS_CHECKER: 'Acme/1.0 (+https://acme.test/checker)' })
  try {
    sent.length = 0
    await get(url, { cache: 'no-store' })
    expect(sent).toEqual(['Acme/1.0 (+https://acme.test/checker)'])
    if (!hasBrowser) return
    sent.length = 0
    await scan(url, { packs, budget: noBudget('none'), items: ['content/no-console-errors'] })
    expect(sent.some(name => name.startsWith('Mozilla/'))).toBe(true)
    for (const name of sent) expect(name).toEndWith('Acme/1.0 (+https://acme.test/checker)')
  } finally {
    restoreName()
  }
}, 120_000)

/** The shop, with the pages `marked` names answered as a firewall's challenge under a 200. */
const challenging =
  (marked: (path: string) => boolean): Site =>
  (path, request, origin) => {
    if (path === '/nu' || path === '/dns' || !marked(path)) return shop(path, request, origin)
    const page = shop(PAGES.includes(path) ? path : '/', request, origin)
    page.headers.set('cf-mitigated', 'challenge')
    return page
  }

test("a challenge under a 200 on the home page is couldn't measure, never a page without a privacy policy or a site with one language", async () => {
  answer = challenging(path => path === '/')
  const items = ['lawful-eu/privacy', 'lawful-eu/terms', 'i18n/hreflang', 'local-business/locations-schema']
  const { results } = await scan(url, { packs, budget: noBudget('none'), items })
  const states = Object.fromEntries(results.filter(result => items.includes(result.item)).map(result => [result.item, stateOf(result)]))
  expect(states).toEqual(Object.fromEntries(items.map(item => [item, 'error refused'])))
}, 120_000)

test('a challenge under a 200 on a page of the crawl is not sampled', async () => {
  answer = challenging(path => path === '/fleet')
  const paths = (await sampled(await crawl(`${url}?challenged`))).map(page => new URL(page.url).pathname)
  expect(paths).toContain('/contact')
  expect(paths).not.toContain('/fleet')
}, 120_000)

test('a challenge under a 200 for a page that does not exist is no soft 404, and for a link it is no page', async () => {
  answer = challenging(path => path === '/fleet' || !PAGES.includes(path))
  const { results } = await scan(url, { packs, budget: noBudget('none'), items: ['seo/internal-links'] })
  const links = results.find(result => result.item === 'seo/internal-links')!
  expect(stateOf(links)).toBe('error refused')
  expect(links.evidence).toContain('200 with a challenge')
  expect(links.evidence).toContain('a login or a firewall')
  expect(links.evidence).not.toContain('looks alive')
}, 120_000)

test('the cloaking probe asks under the checker’s name, as the browser and as the crawler', async () => {
  const sent: string[] = []
  answer = (path, request, origin) => {
    sent.push(request.headers.get('user-agent') ?? '')
    return shop(path, request, origin)
  }
  await sameForUa(['oai-searchbot'], `${url}contact`, url)
  expect(sent.some(name => name.includes('OAI-SearchBot'))).toBe(true)
  for (const name of sent) expect(name).toEndWith(checker())
})
