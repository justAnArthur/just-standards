import { afterAll, describe, expect, test } from 'bun:test'
import { assertValue, bypassed, CHECK_HEADER, checkedSite, get, timed, turnedAway, VERCEL_BYPASS_HEADER, wasRetried, whyUnanswered } from './expect.ts'
import { setEnv } from '../env/index.ts'
import { loopback } from 'just-standards/sdk/testing/loopback'

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/loop.mp4') return new Response(new Uint8Array(1000), { headers: { 'content-type': 'video/mp4' } })
    if (path === '/big.mp4') return new Response(new Uint8Array(5000), { headers: { 'content-type': 'video/mp4' } })
    return new Response('not found', { status: 404 })
  },
})
const origin = `http://localhost:${server.port}`
afterAll(() => server.stop())

describe('assertValue', () => {
  test('a bare assertion means the value exists', async () => {
    expect(await assertValue('x', 'a', {})).toBeUndefined()
    expect(await assertValue('x', undefined, {})).toBe('x is missing')
    expect(await assertValue('x', '', {})).toBe('x is missing')
    expect(await assertValue('topics', [], {})).toBe('topics is missing')
  })

  test('text and length', async () => {
    expect(await assertValue('h', 'nosniff', { equals: 'nosniff' })).toBeUndefined()
    expect(await assertValue('h', 'NOSNIFF', { equals: 'nosniff' })).toContain('expected "nosniff"')
    expect(await assertValue('d', 'A repo.', { not_matches: '\\.$' })).toContain('matches')
    expect(await assertValue('t', 'short', { min_length: 10 })).toContain('under 10')
    expect(await assertValue('topics', ['a', 'b'], { min_length: 3 })).toContain('length 2')
  })

  test('urls and json', async () => {
    expect(await assertValue('u', '/og.png', { absolute_url: true })).toContain('not an absolute URL')
    expect(await assertValue('j', '{"@type":"Organization"}', { json: true })).toBeUndefined()
    expect(await assertValue('j', '{oops', { json: true })).toContain('not valid JSON')
  })

  test('follow fetches the value, resolved against the page', async () => {
    const video = { status: 200, content_type: 'video/mp4', max_bytes: 2000 }
    expect(await assertValue('v', '/loop.mp4', { follow: video }, origin)).toBeUndefined()
    expect(await assertValue('v', '/big.mp4', { follow: video }, origin)).toContain('over 2000')
    expect(await assertValue('v', '/missing.mp4', { follow: video }, origin)).toContain('answered 404')
  })
})

describe('http paths', () => {
  test('resolve against the asset URL, subpath included', async () => {
    const { resolve } = await import('./web/index.ts')
    expect(resolve('/', 'https://a.example')).toBe('https://a.example/')
    expect(resolve('/llms.txt', 'https://u.github.io/modo/')).toBe('https://u.github.io/modo/llms.txt')
    expect(resolve('/', 'https://u.github.io/modo')).toBe('https://u.github.io/modo/')
  })
})

describe("an asset's bypass secret", () => {
  // checked sites on localhost; 127.0.0.1 on another port stands in for every other host (PSI, W3C, a third party)
  const seen: string[] = []
  const said = (who: string, request: Request) => {
    const token = request.headers.get(CHECK_HEADER) ?? ''
    const vercel = token && request.headers.get(VERCEL_BYPASS_HEADER) === token ? '+vercel' : ''
    seen.push(`${who}${new URL(request.url).pathname}=${token}${vercel}`)
  }
  const other = loopback({
    fetch(request) {
      said('other', request)
      return new Response('elsewhere')
    },
  })
  const elsewhere = `http://127.0.0.1:${other.port}`
  const siteNamed = (who: string) =>
    loopback({
      fetch(request) {
        said(who, request)
        const path = new URL(request.url).pathname
        if (path === '/away') return Response.redirect(`${elsewhere}/landing`, 302)
        if (path === '/here') return Response.redirect('/', 301)
        return new Response('home')
      },
    })
  const site = siteNamed('site')
  const second = siteNamed('second')
  const plain = siteNamed('plain')
  const home = `http://localhost:${site.port}`
  afterAll(() => {
    for (const server of [other, site, second, plain]) server.stop(true)
  })

  test("get sends it to the checked site's origin, and not to another origin, a redirect to one included", async () => {
    checkedSite(`${home}/`, 'test-bypass-token')
    seen.length = 0
    expect(await (await get(`${home}/here`)).text()).toBe('home')
    const away = await get(`${home}/away`)
    expect(away.url).toBe(`${elsewhere}/landing`)
    expect(await away.text()).toBe('elsewhere')
    await (await get(`${elsewhere}/api`)).text()
    expect(seen).toEqual([
      'site/here=test-bypass-token+vercel',
      'site/=test-bypass-token+vercel',
      'site/away=test-bypass-token+vercel',
      'other/landing=',
      'other/api=',
    ])
  })

  test("a caller's credentials stop at a redirect to another origin, and don't come back on the way home", async () => {
    const got: string[] = []
    const hears = (who: string, to?: () => string) =>
      loopback({
        fetch(request) {
          const sent = ['authorization', 'cookie', 'x-plain'].filter(name => request.headers.has(name))
          got.push(`${who}${new URL(request.url).pathname}: ${sent.join(' ')}`)
          return new URL(request.url).pathname === '/end' || !to ? new Response('end') : Response.redirect(to(), 302)
        },
      })
    const first: ReturnType<typeof loopback> = hears('first', () => `http://localhost:${middle.port}/`)
    const middle: ReturnType<typeof loopback> = hears('middle', () => `http://localhost:${first.port}/end`)
    const headers = { authorization: 'Bearer test', cookie: 'a=b', 'x-plain': '1' }
    try {
      for (const hosts of ['*', 'localhost']) {
        const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: hosts })
        try {
          got.length = 0
          expect(await (await get(`http://localhost:${first.port}/`, { headers })).text()).toBe('end')
          expect(got).toEqual(['first/: authorization cookie x-plain', 'middle/: x-plain', 'first/end: x-plain'])
        } finally {
          restore()
        }
      }
    } finally {
      first.stop(true)
      middle.stop(true)
    }
  })

  test('a site without a secret that redirects to one with it was let in with that one: it counts for both addresses', async () => {
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
    const locked = loopback({ fetch: request => new Response('', { status: request.headers.has(CHECK_HEADER) ? 200 : 403 }) })
    const outer = loopback({ fetch: () => Response.redirect(`http://localhost:${locked.port}/`, 302) })
    try {
      checkedSite(`http://localhost:${locked.port}/`, 'locked-site-secret')
      checkedSite(`http://localhost:${outer.port}/`)
      const address = `http://localhost:${outer.port}/`
      expect(bypassed(address)).toBe(false)
      expect((await get(address)).status).toBe(200)
      expect(bypassed(address)).toBe(true)
      expect(bypassed(`${address}other`)).toBe(false)
      await (await get(`${address}shop/`)).body?.cancel()
      expect(bypassed(`${address}shop`)).toBe(true)
    } finally {
      restore()
      locked.stop(true)
      outer.stop(true)
    }
  })

  test("each site gets its own asset's secret, never another site's; a site without one gets none", async () => {
    checkedSite(`${home}/`, 'test-bypass-token')
    checkedSite(`http://localhost:${second.port}/`, 'second-site-secret')
    checkedSite(`http://localhost:${plain.port}/`)
    seen.length = 0
    for (const port of [site.port, second.port, plain.port]) await (await get(`http://localhost:${port}/`)).text()
    expect(seen).toEqual(['site/=test-bypass-token+vercel', 'second/=second-site-secret+vercel', 'plain/='])
  })

  test('another asset on the same origin without a secret does not take the first one away', async () => {
    checkedSite(`${home}/`)
    seen.length = 0
    await (await get(`${home}/`)).text()
    expect(seen).toEqual(['site/=test-bypass-token+vercel'])
  })
})

describe('politeness to a checked site', () => {
  let open = 0
  let most = 0
  const starts: number[] = []
  /** What /flaky answers, in order: the first ask, then the retry. */
  let answers: Response[] = []
  let asked = 0
  const site = loopback({
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/flaky') {
        asked++
        return answers.shift() ?? new Response('ok')
      }
      starts.push(performance.now())
      open++
      most = Math.max(most, open)
      await Bun.sleep(path === '/slow' ? 300 : 20)
      open--
      return new Response('ok')
    },
  })
  const home = `http://localhost:${site.port}`
  const other = loopback({
    fetch() {
      asked++
      return new Response('slow down', { status: 429 })
    },
  })
  afterAll(() => {
    site.stop(true)
    other.stop(true)
  })
  const challenge = () => new Response('challenge', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } })

  test('at most STANDARDS_PER_SITE requests to it at once, from every check together', async () => {
    const restore = setEnv({ STANDARDS_SITE_GAP_MS: '0' })
    checkedSite(`${home}/`)
    try {
      most = 0
      await Promise.all(Array.from({ length: 6 }, () => get(`${home}/a`).then(response => response.text())))
      expect(most).toBe(2)
      const wider = setEnv({ STANDARDS_PER_SITE: '3' })
      most = 0
      await Promise.all(Array.from({ length: 6 }, () => get(`${home}/a`).then(response => response.text())))
      wider()
      expect(most).toBe(3)
    } finally {
      restore()
    }
  })

  test('requests to it start a jittered gap apart', async () => {
    const restore = setEnv({ STANDARDS_SITE_GAP_MS: '40', STANDARDS_PER_SITE: '4' })
    checkedSite(`${home}/`)
    try {
      starts.length = 0
      await Promise.all(Array.from({ length: 4 }, () => get(`${home}/a`).then(response => response.text())))
      // three gaps of 20 to 60 ms each
      expect(starts.at(-1)! - starts[0]!).toBeGreaterThanOrEqual(55)
    } finally {
      restore()
    }
  })

  test("timed's clock starts after the request's turn in the queue: waiting behind other checks isn't counted", async () => {
    const restore = setEnv({ STANDARDS_SITE_GAP_MS: '0', STANDARDS_PER_SITE: '1' })
    checkedSite(`${home}/`)
    try {
      const busy = get(`${home}/slow`).then(response => response.text())
      const started = performance.now()
      const { response, ms } = await timed(`${home}/a`)
      await response.text()
      await busy
      expect(performance.now() - started).toBeGreaterThanOrEqual(280)
      expect(ms).toBeLessThan(200)
    } finally {
      restore()
    }
  })

  test('a challenge (403 marked challenge) or a 429 is asked once more after a backoff; a second refusal is marked retried', async () => {
    const restore = setEnv({ STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '20' })
    checkedSite(`${home}/`)
    try {
      asked = 0
      answers = [challenge()]
      const passed = await get(`${home}/flaky`)
      expect([passed.status, asked, wasRetried(passed.headers)]).toEqual([200, 2, false])

      asked = 0
      answers = [new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }), challenge()]
      const refused = await get(`${home}/flaky`)
      expect([refused.status, asked, wasRetried(refused.headers)]).toEqual([403, 2, true])

      // the site turned a second ask away: its next refusal isn't asked again, only marked
      asked = 0
      answers = [challenge()]
      const next = await get(`${home}/flaky`)
      expect([next.status, asked, wasRetried(next.headers)]).toEqual([403, 1, true])

      // a page it answers clears that, and a deny (not a challenge) is never asked again
      answers = []
      await (await get(`${home}/flaky`)).text()
      asked = 0
      answers = [new Response('no', { status: 403, headers: { 'x-vercel-mitigated': 'deny' } })]
      expect((await get(`${home}/flaky`)).status).toBe(403)
      expect(asked).toBe(1)
    } finally {
      restore()
    }
  })

  test('another host (PageSpeed, the Nu checker) and a POST are never asked again', async () => {
    const restore = setEnv({ STANDARDS_RETRY_MS: '20' })
    checkedSite(`${home}/`)
    try {
      asked = 0
      expect((await get(`http://127.0.0.1:${other.port}/`)).status).toBe(429)
      expect(asked).toBe(1)
      asked = 0
      answers = [challenge()]
      expect((await get(`${home}/flaky`, { method: 'POST', body: 'x' })).status).toBe(403)
      expect(asked).toBe(1)
      answers = []
    } finally {
      restore()
    }
  })

  test('a plain 403 (a server denying /.env) is asked once, and leaves a later challenge to be asked again', async () => {
    const restore = setEnv({ STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '20' })
    checkedSite(`${home}/`)
    try {
      asked = 0
      answers = [new Response('Forbidden', { status: 403 })]
      const denied = await get(`${home}/flaky`)
      expect([denied.status, asked, wasRetried(denied.headers)]).toEqual([403, 1, false])
      asked = 0
      answers = [challenge()]
      const passed = await get(`${home}/flaky`)
      expect([passed.status, asked]).toEqual([200, 2])
    } finally {
      restore()
    }
  })

  test('turnedAway: a 429, or a marked challenge at any status; a plain refusal is final', () => {
    expect(turnedAway(new Response('', { status: 429 }))).toBe(true)
    expect(turnedAway(new Response('', { status: 403, headers: { 'cf-mitigated': 'challenge' } }))).toBe(true)
    expect(turnedAway(new Response('', { status: 403 }))).toBe(false)
    expect(turnedAway(new Response('', { status: 401 }))).toBe(false)
    expect(turnedAway(new Response('', { status: 404 }))).toBe(false)
    expect(turnedAway(new Response('', { status: 200, headers: { 'x-vercel-mitigated': 'challenge' } }))).toBe(true)
    expect(turnedAway(new Response('', { status: 466 }))).toBe(false)
  })
})

describe('a request its caller gives up', () => {
  const asked: string[] = []
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      asked.push(pathname)
      if (pathname === '/hangs') await new Promise(() => undefined)
      if (pathname === '/slow') await Bun.sleep(700)
      if (pathname === '/challenge') return new Response('', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } })
      if (pathname === '/body') return new Response(new ReadableStream({ start: body => body.enqueue(new TextEncoder().encode('a')) }))
      return new Response('ok')
    },
  })
  const at = (path: string) => `http://127.0.0.1:${site.port}${path}`
  afterAll(() => site.stop(true))
  /** Gives up after 100 ms: how the request ended, and after how long. */
  const givenUp = async (ask: (signal: AbortSignal) => Promise<unknown>) => {
    const up = new AbortController()
    setTimeout(() => up.abort(new Error('given up')), 100)
    const started = performance.now()
    const error = await ask(up.signal).then(
      () => undefined,
      (why: unknown) => why,
    )
    return { said: (error as Error | undefined)?.message, why: whyUnanswered(error), soon: performance.now() - started < 500 }
  }

  test("it ends at once, its body too, and that is not the site's silence", async () => {
    const ended = { said: 'given up', why: undefined, soon: true }
    expect(await givenUp(signal => get(at('/hangs'), { signal }))).toEqual(ended)
    expect(await givenUp(async signal => (await get(at('/body'), { signal })).text())).toEqual(ended)
    // a site that doesn't answer is unavailable still, whatever signal came along
    const gone = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
    const { port } = gone
    await gone.stop(true)
    const error = await get(`http://127.0.0.1:${port}/`, { signal: new AbortController().signal }).catch((why: unknown) => why)
    expect(whyUnanswered(error)).toBe('unavailable')
  })

  test('it ends in the wait before a site that turned it away is asked again', async () => {
    const restore = setEnv({ STANDARDS_RETRY_MS: '4000' })
    try {
      checkedSite(at('/'))
      asked.length = 0
      expect(await givenUp(signal => get(at('/challenge'), { signal }))).toEqual({ said: 'given up', why: undefined, soon: true })
      expect(asked).toEqual(['/challenge'])
    } finally {
      restore()
    }
  })

  test('one that waits for its turn at the site leaves the queue, and is never sent', async () => {
    const restore = setEnv({ STANDARDS_PER_SITE: '1', STANDARDS_SITE_GAP_MS: '0' })
    try {
      checkedSite(at('/'))
      asked.length = 0
      const first = get(at('/slow'))
      const second = givenUp(signal => get(at('/never'), { signal }))
      const third = get(at('/third'))
      expect(await second).toEqual({ said: 'given up', why: undefined, soon: true })
      expect([(await first).status, (await third).status, asked]).toEqual([200, 200, ['/slow', '/third']])
      // its turn went to the one behind it, and came back: the site takes one more
      expect((await get(at('/fourth'))).status).toBe(200)
      // given up before it asked
      await expect(get(at('/never'), { signal: AbortSignal.abort(new Error('before')) })).rejects.toThrow('before')
      // and while it waits for the gap between two requests
      const gap = setEnv({ STANDARDS_SITE_GAP_MS: '5000' })
      try {
        await get(at('/fifth'))
        expect(await givenUp(signal => get(at('/never'), { signal }))).toEqual({ said: 'given up', why: undefined, soon: true })
      } finally {
        gap()
      }
      expect(asked).not.toContain('/never')
    } finally {
      restore()
    }
  }, 20_000)
})
