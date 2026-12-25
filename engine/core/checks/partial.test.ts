// A partial scan says of an item what the full scan says: each item alone and each interval against the full scan, on local
// sites. And it asks the site for less.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { setEnv } from '../env/index.ts'
import { browserAvailable } from 'just-standards/sdk/testing/browser'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { BUNDLED_PACKS, Interval, type LoadedItem, type LoadedPack, loadPacks, type Result } from '../workspace/index.ts'
import { noBudget } from './budget.ts'
import { scan, scanItems, type ScanOptions, selectItems, urlItems } from './scan.ts'

const hasBrowser = await browserAvailable('partial scans')
const packs = await loadPacks([BUNDLED_PACKS])
const free = { budget: noBudget('none') }

const PIXEL = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
const typed = (body: string | Uint8Array<ArrayBuffer>, type: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': type, ...headers } })

type Site = (path: string, request: Request, origin: string) => Response

/** A car hire in two languages, with a place, a video, a login, cookies, a sitemap and legal pages: every feature an item asks for. */
const shop: Site = (path, _, origin) => {
  const COPY = {
    sk: {
      title: 'Požičovňa áut Bratislava',
      text: 'Požičajte si auto v Bratislave za minútu, vyzdvihnite ho v meste a vráťte, keď skončíte. Ceny od 29 € na deň.',
    },
    en: {
      title: 'Car hire in Bratislava',
      text: 'Book a car in Bratislava in a minute, pick it up in town and bring it back when you are done. Prices from €29 a day.',
    },
  }
  const PAGES = ['', '/fleet', '/contact', '/privacy', '/terms']
  if (path === '/robots.txt') return typed(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`, 'text/plain')
  if (path === '/sitemap.xml') {
    const urls = ['/sk', '/en'].flatMap(lang => PAGES.map(page => `<url><loc>${origin}${lang}${page}</loc></url>`))
    return typed(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url>${urls.join('')}</urlset>`, 'application/xml')
  }
  if (path === '/nu') return Response.json({ messages: [] })
  if (path === '/dns') return Response.json({ Status: 0, Answer: [] })
  if (path === '/car.png') return typed(PIXEL, 'image/png')
  if (path === '/site.css')
    return typed('body{font:16px sans-serif;color:#111;background:#fff}', 'text/css', { 'cache-control': 'max-age=31536000, immutable' })
  const lang = path === '/en' || path.startsWith('/en/') ? 'en' : 'sk'
  const page = path === '/' ? '' : path.replace(/^\/(sk|en)/, '')
  if (!PAGES.includes(page)) return new Response('not found', { status: 404 })
  const { title, text } = COPY[lang]
  const place = {
    '@context': 'https://schema.org',
    '@type': 'AutoRental',
    name: 'Acme',
    url: origin,
    telephone: '+421 900 000 000',
    address: { '@type': 'PostalAddress', streetAddress: 'Hlavná 1', addressLocality: 'Bratislava', postalCode: '811 01', addressCountry: 'SK' },
    openingHours: 'Mo-Fr 08:00-18:00',
  }
  return typed(
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}${page && ` ${page.slice(1)}`} · Acme</title><meta name="description" content="${text}"><link rel="canonical" href="${origin}/${lang}${page}">
<link rel="alternate" hreflang="sk" href="${origin}/sk${page}"><link rel="alternate" hreflang="en" href="${origin}/en${page}"><link rel="stylesheet" href="/site.css">
<script type="application/ld+json">${JSON.stringify(place)}</script></head><body>
<header><nav>${PAGES.map(to => `<a href="/${lang}${to}">${to || 'Acme'}</a>`).join(' ')} <a href="/sk${page}" lang="sk">Slovenčina</a> <a href="/en${page}" lang="en">English</a> <a href="/login">Login</a></nav></header>
<main><h1>${title} ${page}</h1><p>${text}</p><img src="/car.png" alt="A car" width="20" height="20"><video src="/car.mp4" controls></video><a href="/gone">Old offer</a>
<p>Acme s.r.o., Hlavná 1, 811 01 Bratislava, IČO 12345678, <a href="tel:+421900000000">+421 900 000 000</a></p><form><label>Name <input name="name"></label><button>Book</button></form></main>
</body></html>`,
    'text/html; charset=utf-8',
    { 'set-cookie': 'session=1; Path=/; HttpOnly; SameSite=Lax', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=0' },
  )
}
/** A site whose firewall turns the checker away everywhere. */
const walled: Site = () => new Response('no', { status: 403, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' } })

/** A site that limits its visitors for an hour, whatever they ask for. */
const limited: Site = () => new Response('slow down', { status: 429, headers: { 'retry-after': '3600' } })

let answer: Site = shop
let asked = 0
const server = loopback({
  idleTimeout: 60,
  fetch(request) {
    const { pathname, origin } = new URL(request.url)
    if (pathname !== '/nu' && pathname !== '/dns') asked++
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

const stateOf = ({ state, reason }: Result) => (reason ? `${state} ${reason}` : state)
const statesOf = (results: Result[]) => Object.fromEntries(results.map(result => [result.item, stateOf(result)]))

/** A scan's states, with the requests it made and the time it took. */
async function measured(options: ScanOptions = {}) {
  const [before, started] = [asked, performance.now()]
  const summary = await scan(url, { packs, ...free, ...options })
  return { summary, states: statesOf(summary.results), requests: asked - before, seconds: Math.round((performance.now() - started) / 100) / 10 }
}

/** The items of `states` whose result differs from the full scan's. */
const unlike = (states: Record<string, string>, full: Record<string, string>) =>
  Object.entries(states).flatMap(([item, state]) => (full[item] === state ? [] : [`${item}: ${state} in part, ${full[item]} in full`]))

describe.skipIf(!hasBrowser)('a partial scan against the full one', () => {
  test('each interval, and each item alone, says what the full scan says', async () => {
    answer = shop
    const full = await measured()
    expect(full.summary).not.toHaveProperty('coverage')
    // a site with something to say: every state, and every feature
    expect(new Set(Object.values(full.states).map(state => state.split(' ')[0]))).toEqual(new Set(['pass', 'fail', 'error', 'manual', 'na']))
    const said = [`full: ${full.summary.results.length} items, ${full.requests} requests, ${full.seconds} s`]
    for (const interval of Interval.options) {
      const part = await measured({ intervals: [interval] })
      expect(Object.keys(part.states).sort()).toEqual(
        scanItems(packs)
          .filter(item => item.interval === interval)
          .map(item => item.key)
          .sort(),
      )
      expect(unlike(part.states, full.states)).toEqual([])
      expect(part.summary.jurisdiction).toEqual(full.summary.jurisdiction!)
      said.push(`${interval}: ${part.summary.results.length} items, ${part.requests} requests, ${part.seconds} s`)
      if (interval === 'daily') expect(part.requests).toBeLessThan(full.requests / 4)
    }
    console.log(said.join('\n'))
    const differ: string[] = []
    for (const item of scanItems(packs)) {
      const { states } = await measured({ items: [item.key] })
      if (!(item.key in states)) differ.push(`${item.key} is missing`)
      differ.push(...unlike(states, full.states))
    }
    expect(differ).toEqual([])
  }, 900_000)

  test('on a site that refuses the checker, what it refused comes with the check that says so', async () => {
    answer = walled
    const full = await measured()
    for (const options of [{ intervals: ['weekly' as const] }, { items: ['seo/titles'] }, { items: ['i18n/hreflang', 'lawful-eu/privacy'] }]) {
      const { states } = await measured(options)
      expect(unlike(states, full.states)).toEqual([])
      expect(states['ai-visibility/reachable']).toBe('fail')
    }
  }, 300_000)
})

test('a site that answers 429 is given as the reason, whichever check meets the 429 first', async () => {
  answer = limited
  const ASKED = ['performance/static-cache', 'lawful-eu/privacy', 'security/cors', 'ai-visibility/ai-crawlers', 'seo/titles', 'security/headers']
  const [...lines] = await Promise.all([ASKED, [...ASKED].reverse()].map(items => measured({ items })))
  for (const item of ASKED) {
    const alone = await measured({ items: [item] })
    expect([item, alone.states[item], ...lines.map(({ states }) => states[item])]).toEqual([item, ...Array(3).fill('error refused')])
  }
}, 120_000)

test('a check left out of a partial scan asks the site nothing, by its old name too, and the other results are the same', async () => {
  answer = shop
  const items = ['seo/titles', 'security/headers']
  const both = await measured({ items })
  const without = await measured({ items, without: ['website/security-headers'] })
  expect(without.states).toEqual({ ...both.states, 'security/headers': 'error budget' })
  expect(without.summary.left_out).toEqual(['security/headers'])
  // the two share a crawl, so what one asks shows alone: left out, only the home page is read, for the scan's jurisdiction
  const alone = await measured({ items: ['seo/titles'] })
  const none = await measured({ items: ['seo/titles'], without: ['seo/titles'] })
  expect([alone.requests > 1, none.requests]).toEqual([true, 1])
}, 60_000)

test('the check that says whether the site lets the checker in stays out when it is left out, and an end of time changes nothing', async () => {
  answer = limited
  const items = ['seo/titles', 'ai-visibility/reachable']
  expect((await measured({ items, without: ['ai-visibility/reachable'] })).states).toEqual({
    'seo/titles': 'error refused',
    'ai-visibility/reachable': 'error budget',
  })
  const { states, summary } = await measured({ items, without: ['ai-visibility/reachable'], maxSeconds: 0 })
  expect(states).toEqual({ 'seo/titles': 'error time', 'ai-visibility/reachable': 'error budget' })
  expect(summary.unfinished).toEqual(['seo/titles'])
}, 60_000)

/** A pack of made-up items that ask for nothing: each passes or fails as told. */
const made = (items: Record<string, Partial<LoadedItem>>) => {
  const template = scanItems(packs).find(item => item.check.kind === 'http')!
  const entries = Object.entries(items).map(([id, fields]) => ({
    ...template,
    aliases: [],
    implies: [],
    applies_when: undefined,
    id,
    pack: 'made',
    key: `made/${id}`,
    ...fields,
  }))
  return new Map([['made', { ...packs.get('seo')!, id: 'made', entries } as LoadedPack]])
}

describe('which items a scan runs', () => {
  const keys = (items: LoadedItem[]) => items.map(item => item.key).sort()

  test('names and intervals together, each once, an old name included', () => {
    const daily = scanItems(packs).filter(item => item.interval === 'daily')
    expect(keys(selectItems(packs, { intervals: ['daily'], items: ['seo/titles', 'website/security-headers', 'seo/titles'] }))).toEqual(
      [...keys(daily), 'seo/titles'].sort(),
    )
    expect(selectItems(packs)).toEqual(scanItems(packs))
  })

  test("what can't run is refused by name, never left out, and so is a selection of nothing", () => {
    const refusal = (items: string[], ownerAgreed?: boolean) => {
      try {
        return keys(selectItems(packs, { items, ownerAgreed }))
      } catch (error) {
        return (error as Error).message
      }
    }
    expect(refusal(['seo/titles', 'seo/nothing'])).toContain('there is no item seo/nothing')
    expect(refusal(['repo/readme'])).toContain("repo/readme isn't for websites")
    expect(refusal([])).toContain('asked for no item')
    for (const item of urlItems(packs).filter(item => !scanItems(packs).includes(item))) {
      expect(refusal([item.key])).toContain(`${item.key} needs the agreement of the site's owner`)
      expect(refusal([item.key], true)).toEqual([item.key])
    }
    // the agreement is for what is named: no interval brings a probe along
    expect(keys(selectItems(packs, { intervals: ['daily'], ownerAgreed: true }))).not.toContain('security/exposed-files')
  })

  test('an item runs with those it implies and those that imply it, whose results decide its own', async () => {
    const answers = (status: number): LoadedItem['check'] => ({ kind: 'http', requests: [{ path: '/', expect: [{ status }] }] })
    const site = made({ strict: { check: answers(200), implies: ['made/loose'] }, loose: { check: answers(404) }, other: { check: answers(200) } })
    answer = shop
    for (const name of ['made/strict', 'made/loose']) {
      const summary = await scan(url, { packs: site, ...free, items: [name] })
      expect(keys(selectItems(site, { items: [name] }))).toEqual(['made/loose', 'made/strict'])
      expect(summary.implied_by).toEqual({ 'made/loose': 'made/strict' })
    }
  })

  test('an intrusive probe runs after everything else: a firewall may refuse what follows it', async () => {
    const log: string[] = []
    answer = path => (log.push(path), log.includes('/.env') ? new Response('no', { status: 403 }) : typed('<h1>Cars</h1>', 'text/html'))
    const asks = (path: string): LoadedItem['check'] => ({ kind: 'http', requests: [{ path, expect: [{ status: 200 }] }] })
    const site = made({ a: { check: asks('/.env'), intrusive: true }, b: { check: asks('/b') }, c: { check: asks('/c') } })
    const summary = await scan(url, { packs: site, ...free, items: ['made/a', 'made/b', 'made/c'], ownerAgreed: true })
    expect(statesOf(summary.results)).toEqual({ 'made/a': 'error refused', 'made/b': 'pass', 'made/c': 'pass' })
    // the home page is read (for the jurisdiction) before the probe too
    expect(log.at(-1)).toBe('/.env')
  })
})
