import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeBrowser, type Visit } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { browserAnswer, judge, plainAnswer, servedThrough } from './check.ts'

setDefaultTimeout(90_000)

const visit = (status: number, extra: Partial<Visit> = {}) => ({ url: 'https://acme.example/', final: 'https://acme.example/', status, ...extra }) as Visit
const response = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) })

describe('one answer', () => {
  test("a browser's challenge is a refusal, named by the firewall the visit saw", () => {
    expect(browserAnswer(visit(403, { challenged: 'Cloudflare' }))).toEqual({
      kind: 'refused',
      said: '403 with a challenge',
      status: 403,
      firewall: 'Cloudflare',
    })
  })
  test('a 401 or 403 is a refusal, a 429 a rate limit; a 2xx is the page; a 5xx, a 404 or no answer is nothing to judge', () => {
    for (const status of [401, 403]) expect(browserAnswer(visit(status)).kind).toBe('refused')
    expect(browserAnswer(visit(429)).kind).toBe('limited')
    expect(browserAnswer(visit(200)).kind).toBe('loaded')
    for (const status of [404, 500, 503]) expect(browserAnswer(visit(status)).kind).toBe('broken')
    expect(browserAnswer(visit(0, { error: 'net::ERR_NAME_NOT_RESOLVED' }))).toEqual({
      kind: 'broken',
      said: 'no page (net::ERR_NAME_NOT_RESOLVED)',
      unexplained: true,
    })
  })
  test('a plain request names a firewall only from its own header; a CDN is only what the answer was served through', () => {
    expect(plainAnswer(response(403, { 'cf-mitigated': 'challenge', server: 'cloudflare' }))).toEqual({
      kind: 'refused',
      said: '403 with a challenge',
      status: 403,
      firewall: 'Cloudflare',
      via: 'Cloudflare',
    })
    expect(plainAnswer(response(403, { 'x-vercel-mitigated': 'deny' }))).toEqual({ kind: 'refused', said: '403', status: 403, firewall: "Vercel's firewall" })
    expect(plainAnswer(response(403, { server: 'AkamaiGHost' }))).toEqual({ kind: 'refused', said: '403', status: 403, via: 'Akamai' })
    // the app's own 403 behind Cloudflare is not Cloudflare's
    expect(plainAnswer(response(403, { server: 'cloudflare' }))).toEqual({ kind: 'refused', said: '403', status: 403, via: 'Cloudflare' })
    expect(plainAnswer(response(403, { 'x-datadome-cid': 'AHrl' }))).toEqual({ kind: 'refused', said: '403', status: 403, firewall: 'DataDome' })
    expect(plainAnswer(response(429))).toEqual({ kind: 'limited', said: '429', status: 429 })
    expect(plainAnswer(response(429, { 'cf-mitigated': 'challenge' })).kind).toBe('refused')
    expect(plainAnswer(response(200, { server: 'cloudflare' })).kind).toBe('loaded')
    expect(servedThrough(new Headers({ server: 'nginx' }))).toBeUndefined()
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
  test('a refusal no firewall claims is the host, served through its CDN', () => {
    const outcome = judge('/', { kind: 'refused', said: '403' }, { kind: 'refused', said: '403', via: 'Akamai' })
    expect(outcome).toMatchObject({ state: 'fail' })
    expect(outcome.evidence).toStartWith('the host (served through Akamai) turned the checker away from /')
  })
  test("a rate limit (a 429 without a challenge) is couldn't measure, never not met", () => {
    expect(judge('/', refusedBy, { kind: 'limited', said: '429' })).toMatchObject({
      state: 'error',
      reason: 'refused',
      evidence: expect.stringContaining('rate limited'),
    })
    expect(judge('/', { kind: 'limited', said: '429' }, loaded)).toMatchObject({ state: 'error', reason: 'refused' })
  })
  test('one refused and the other let in is for a person', () => {
    expect(judge('/', loaded, { kind: 'refused', said: '403' }).state).toBe('manual')
    expect(judge('/', refusedBy, loaded).state).toBe('manual')
  })
  test.each([400, 402, 404, 410, 418, 451, 999])('%i to both readers is not met, and no refusal', status => {
    const broken = { kind: 'broken', said: `${status}`, status } as const
    expect(judge('/', broken, broken)).toMatchObject({ state: 'fail', answer: { status, refusal: false } })
  })
  test.each([500, 503])("%i to both readers is couldn't measure, unavailable", status => {
    const broken = { kind: 'broken', said: `${status}`, status } as const
    const outcome = judge('/', broken, broken)
    expect(outcome).toMatchObject({ state: 'error', reason: 'unavailable' })
    expect(outcome).not.toHaveProperty('answer')
  })
  test("no answer to both readers is couldn't measure, never not met", () => {
    const silent = { kind: 'broken', said: 'no answer (timeout)' } as const
    expect(judge('/', silent, silent)).toMatchObject({ state: 'error', reason: 'unavailable' })
  })
  test("an outage is couldn't measure, never not met", () => {
    const erroring = { kind: 'broken', said: '503', status: 503 } as const
    for (const [browser, plain] of [
      [refusedBy, erroring],
      [erroring, refusedBy],
    ] as const) {
      const outcome = judge('/', browser, plain)
      expect(outcome).toMatchObject({ state: 'error', reason: 'unavailable' })
      expect(outcome).not.toHaveProperty('answer')
    }
    // no page for a cause that can't be told (the site, the network, the checker): no reason, never a guess
    const unexplained = judge('/', { kind: 'broken', said: 'no page (timeout)', unexplained: true }, loaded)
    expect(unexplained.state).toBe('error')
    expect(unexplained).not.toHaveProperty('reason')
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
// a firewall that lets the checker through with the site's bypass secret only
const bypassing = serve({
  '/': request =>
    request.headers.get('x-standards-check') === 'acme-secret'
      ? new Response(page, { headers: { 'content-type': 'text/html' } })
      : new Response('Just a moment...', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
})

afterAll(async () => {
  for (const s of [open, walled, uaRule, down, bypassing]) s.stop()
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
  test("a home page that answers everyone a server error is couldn't measure", async () => {
    expect(await checkItem('ai-visibility/reachable', down.url('/'))).toMatchObject({ state: 'error', reason: 'unavailable' })
  })
  test("a site without a secret that leads to one with it isn't passed on that one's secret", async () => {
    const wsDir = await mkdtemp(join(tmpdir(), 'reachable-'))
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
    // it lets browsers in, and other readers with its secret only
    const inner = serve({
      '/': request =>
        /Chrome/.test(request.headers.get('user-agent') ?? '') || request.headers.get('x-standards-check') === 'acme-secret'
          ? new Response(page, { headers: { 'content-type': 'text/html' } })
          : new Response('Just a moment...', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
    })
    const outer = serve({ '/': () => Response.redirect(inner.url('/'), 302) })
    try {
      await writeFile(join(wsDir, 'secrets.yml'), 'acme-bypass: acme-secret\n')
      await checkItem('ai-visibility/reachable', inner.url('/'), { asset: { check_bypass: 'acme-bypass' }, wsDir })
      expect(await checkItem('ai-visibility/reachable', outer.url('/'), { wsDir })).toMatchObject({ state: 'manual' })
    } finally {
      restore()
      inner.stop()
      outer.stop()
      await rm(wsDir, { recursive: true, force: true })
    }
  })
  test("a site that only shows another one's page in a frame is judged by its own", async () => {
    const wsDir = await mkdtemp(join(tmpdir(), 'reachable-'))
    const embedding = serve({
      '/': () => new Response(html('', `<h1>Hi</h1><iframe src="${bypassing.url('/')}" title="Other"></iframe>`), { headers: { 'content-type': 'text/html' } }),
    })
    try {
      await writeFile(join(wsDir, 'secrets.yml'), 'acme-bypass: acme-secret\n')
      await checkItem('ai-visibility/reachable', bypassing.url('/'), { asset: { check_bypass: 'acme-bypass' }, wsDir })
      expect(await checkItem('ai-visibility/reachable', embedding.url('/'), { wsDir })).toMatchObject({ state: 'pass' })
    } finally {
      embedding.stop()
      await rm(wsDir, { recursive: true, force: true })
    }
  })
  test('a site the checker passes with its bypass secret is for a person to check from outside it', async () => {
    const wsDir = await mkdtemp(join(tmpdir(), 'reachable-'))
    try {
      await writeFile(join(wsDir, 'secrets.yml'), 'acme-bypass: acme-secret\n')
      const outcome = await checkItem('ai-visibility/reachable', bypassing.url('/'), { asset: { check_bypass: 'acme-bypass' }, wsDir })
      expect(outcome).toMatchObject({ state: 'manual', evidence: expect.stringContaining('bypass secret') })
    } finally {
      await rm(wsDir, { recursive: true, force: true })
    }
  })
})
