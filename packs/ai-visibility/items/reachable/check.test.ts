import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Context, closeBrowser, type Visit } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import reachable, { browserAnswer, firewallOf, judge, plainAnswer } from './check.ts'

setDefaultTimeout(90_000)

const visit = (status: number, extra: Partial<Visit> = {}) => ({ url: 'https://acme.example/', final: 'https://acme.example/', status, ...extra }) as Visit
const response = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) })

describe('one answer', () => {
  test("a browser's challenge is a refusal, named by the firewall the visit saw", () => {
    expect(browserAnswer(visit(403, { challenged: 'Cloudflare' }))).toEqual({ kind: 'refused', said: '403 with a challenge', firewall: 'Cloudflare' })
  })
  test('a 401, 403 or 429 is a refusal; a 2xx is the page; a 5xx, a 404 or no answer is nothing to judge', () => {
    for (const status of [401, 403, 429]) expect(browserAnswer(visit(status)).kind).toBe('refused')
    expect(browserAnswer(visit(200)).kind).toBe('loaded')
    for (const status of [404, 500, 503]) expect(browserAnswer(visit(status)).kind).toBe('broken')
    expect(browserAnswer(visit(0, { error: 'net::ERR_NAME_NOT_RESOLVED' }))).toEqual({ kind: 'broken', said: 'no page (net::ERR_NAME_NOT_RESOLVED)' })
  })
  test('a plain request names the firewall from its challenge header, else the CDN that answered', () => {
    expect(plainAnswer(response(403, { 'cf-mitigated': 'challenge', server: 'cloudflare' }))).toEqual({
      kind: 'refused',
      said: '403 with a challenge',
      firewall: 'Cloudflare',
    })
    expect(plainAnswer(response(403, { server: 'AkamaiGHost' }))).toEqual({ kind: 'refused', said: '403', firewall: 'Akamai' })
    expect(plainAnswer(response(403, { 'x-datadome-cid': 'AHrl' }))).toEqual({ kind: 'refused', said: '403', firewall: 'DataDome' })
    expect(plainAnswer(response(429))).toEqual({ kind: 'refused', said: '429' })
    expect(plainAnswer(response(200, { server: 'cloudflare' })).kind).toBe('loaded')
    expect(firewallOf(new Headers({ server: 'nginx' }))).toBeUndefined()
  })
  test("junk: a challenge served with 200 is the firewall's page, not the site", () => {
    expect(plainAnswer(response(200, { 'x-vercel-mitigated': 'challenge' })).kind).toBe('refused')
  })
})

describe('the verdict', () => {
  const loaded = { kind: 'loaded', said: '200' } as const
  const refusedBy = { kind: 'refused', said: '403 with a challenge', firewall: 'Cloudflare' } as const
  test('both loading is met', () => {
    expect(judge('/', loaded, loaded)).toEqual({ state: 'pass', evidence: '/ loads for the checker: a browser got 200, a plain request 200' })
  })
  test('both refused is not met, naming the firewall', () => {
    const outcome = judge('/', refusedBy, { kind: 'refused', said: '403', firewall: 'Cloudflare' })
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toStartWith('Cloudflare turned the checker away from / (a browser got 403 with a challenge, a plain request 403)')
  })
  test('one refused and the other let in is for a person', () => {
    expect(judge('/', loaded, { kind: 'refused', said: '403' }).state).toBe('manual')
    expect(judge('/', refusedBy, loaded).state).toBe('manual')
  })
  test("an outage is couldn't measure, never not met", () => {
    expect(judge('/', refusedBy, { kind: 'broken', said: '503' }).state).toBe('error')
    expect(judge('/', { kind: 'broken', said: 'no page (timeout)' }, loaded).state).toBe('error')
  })
  test("a site the checker passes with its bypass secret isn't measured", async () => {
    const ctx = { asset: { id: 'site', kind: 'website', url: 'https://acme.example/', check_bypass: 'acme-bypass' } } as unknown as Context
    expect(await reachable([visit(200)], ctx)).toMatchObject({ state: 'error' })
  })
})

const available = await browserAvailable('ai-visibility/reachable')

const page = html('<main><h1>Acme</h1><p>Car rental in Bratislava.</p></main>')
const open = serve({ '/': page })
// a firewall's managed challenge to every automated reader
const walled = serve({
  '/': () => new Response('<html><body>Just a moment...</body></html>', { status: 403, headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
})
// a rule on clients that aren't Chrome: the browser gets in, a plain fetch doesn't
const uaRule = serve({
  '/': request =>
    /Chrome\//.test(request.headers.get('user-agent') ?? '')
      ? new Response(page, { headers: { 'content-type': 'text/html' } })
      : new Response('Forbidden', { status: 403 }),
})
const down = serve({ '/': () => new Response('Bad gateway', { status: 502 }) })

afterAll(async () => {
  for (const s of [open, walled, uaRule, down]) s.stop()
  await closeBrowser()
})

describe.if(available)('on a site', () => {
  test('a home page that loads for a browser and a plain request passes', async () => {
    expect(await checkItem('ai-visibility/reachable', open.url('/'))).toMatchObject({ state: 'pass' })
  })
  test('a firewall that challenges every automated reader fails, named', async () => {
    const outcome = await checkItem('ai-visibility/reachable', walled.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('Cloudflare turned the checker away')
  })
  test('a rule only the plain request trips is for a person', async () => {
    expect(await checkItem('ai-visibility/reachable', uaRule.url('/'))).toMatchObject({ state: 'manual' })
  })
  test('a site that is down is an error, not a refusal', async () => {
    expect(await checkItem('ai-visibility/reachable', down.url('/'))).toMatchObject({ state: 'error' })
  })
})
