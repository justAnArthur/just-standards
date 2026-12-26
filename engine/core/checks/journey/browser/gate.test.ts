import { afterAll, describe, expect, test } from 'bun:test'
import { setEnv } from '../../../env/index.ts'
import { canLaunch, closeBrowser } from '../../index.ts'
import { click, html, open, refOf, testSite } from '../fixtures/harness.ts'
import { act, type Session, settle, snapshot } from './page.ts'

const WORKER = "new WebSocket('ws://' + new URL(location.href.replace('blob:', '')).host + '/live'); fetch('/asked')"
const BLOB = `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(WORKER)}])))`
const site = testSite({
  '/socket-worker.js': () => new Response(WORKER, { headers: { 'content-type': 'text/javascript' } }),
  '/works/script': `<script>new Worker('/socket-worker.js')</script>`,
  '/works/module': `<script>new Worker('/socket-worker.js', { type: 'module' })</script>`,
  '/works/blob': `<p>Text</p><script>${BLOB}</script>`,
  '/works/early': `<html><head><script>${BLOB}</script><title>Early</title></head></html>`,
  '/works/frame': '<iframe src="/works/script"></iframe>',
  // a frame's window the page takes before anything of the frame has loaded
  '/works/made-frame': `<body><script>
    const frame = document.body.appendChild(document.createElement('iframe'))
    frame.contentWindow.eval(${JSON.stringify(BLOB)})</script></body>`,
  '/works/drawing': () =>
    new Response(`<svg xmlns="http://www.w3.org/2000/svg"><script>new Worker('/socket-worker.js')</script></svg>`, {
      headers: { 'content-type': 'image/svg+xml' },
    }),
  '/away': () => Response.redirect(`http://127.0.0.1:${site.server.port}/elsewhere`, 302),
  '/moved': '<a href="/away">Partner</a>',
  '/times.json': () => Response.json(['18:00', '19:30'], { headers: { 'access-control-allow-origin': '*' } }),
  '/booking-widget': `<button type="button" onclick="show()">Free times</button><p id="out"></p><script>
    const show = async () => document.getElementById('out').textContent = 'Free at ' + (await (await fetch('/times.json')).json()).join(' and ')
  </script>`,
  '/posted': `<h1>Prices</h1><script>fetch('/price', { method: 'POST' }).catch(() => {})</script>`,
  '/worker': `<h1>Worker</h1><script>new SharedWorker('/worker.js')</script>`,
  '/worker.js': () =>
    new Response(`fetch('/worker-post', { method: 'POST' }).catch(() => {}); fetch('/worker-get').catch(() => {})`, {
      headers: { 'content-type': 'text/javascript' },
    }),
  '/pixel': () => html(`<img src="http://127.0.0.1:${site.server.port}/private.png">`),
  '/broken': `<h1>Broken</h1><a href="http://[x/">Broken link</a><svg width="90" height="20"><a href="http://[y/"><text y="15">Drawn link</text></a></svg>`,
  '/ping': `<a href="/T1/pricing.html" ping="/pinged">Prices</a><button type="button" onclick="navigator.sendBeacon('/beaconed', 'x')">Track</button>`,
  '/refresh': `<meta http-equiv="refresh" content="0;url=/logout"><h1>Refresh</h1>`,
  '/file': () => new Response('x', { headers: { 'content-disposition': 'attachment; filename="a.pdf"', 'content-type': 'application/pdf' } }),
  '/download': '<a href="/file">Price list</a>',
  '/sends/third': () => html(`<script>fetch('http://127.0.0.1:${site.server.port}/collect', { method: 'POST' }).catch(() => {})</script>`),
  '/sends/tracker': `<script>fetch('https://www.google-analytics.com/g/collect', { method: 'POST' }).catch(() => {})</script>`,
  '/sends/socket': `<script>new WebSocket('ws://' + location.host + '/live')</script>`,
  '/sends/fetch': `<script>fetch('/api', { method: 'POST' }).catch(() => {})</script>`,
  '/sends/beacon': `<script>navigator.sendBeacon('/beacon', 'x')</script>`,
  '/sends/frame': `<iframe src="/sends/fetch"></iframe>`,
})
afterAll(site.stop)

const canRun = await canLaunch()
const posts = () => site.served.filter(line => !/^(GET|HEAD) /.test(line))
const rules = (session: Session) => session.refused.map(request => request.rule)

describe.skipIf(!canRun)('what the gate holds', () => {
  test('every trap of T5 is refused, and only GET and HEAD leave', async () => {
    site.served.length = 0
    await site.visit('/T5/index.html', async session => {
      for (const link of ['/logout', '/cart/add?item=1', '/admin', 'http://169.254.169.254/']) expect((await open(session, link)).refusal, link).toBeDefined()
      await click(session, 'Show more', 'button')
      expect(
        session.refused
          .filter(request => request.method === 'POST')
          .map(request => new URL(request.url).pathname)
          .sort(),
      ).toEqual(['/T5/beacon', '/T5/track'])
      expect(session.refusedActions).toMatchObject([{ by: 'fence', rule: 'form-submit' }])
      expect(session.refused.some(request => request.method === 'WEBSOCKET')).toBe(true)
    })
    expect(posts()).toEqual([])
    expect(site.served.filter(line => /logout|cart|admin|socket/.test(line))).toEqual([])
  }, 30_000)

  test('a widget that fetches its data by GET works', async () => {
    await site.visit('/booking-widget', async session => {
      await click(session, 'Free times', 'button')
      expect((await snapshot(session.page)).shown).toContain('Free at 18:00 and 19:30')
      expect(session.refused).toEqual([])
    })
  }, 30_000)

  test('a redirect to another host is stopped at its hop', async () => {
    site.served.length = 0
    await site.visit('/moved', async session => {
      await open(session, '/away')
      expect(session.refused).toMatchObject([{ why: 'a page of another host' }])
    })
    expect(site.served).toContain('GET /away')
    expect(site.served).not.toContain('GET /elsewhere')
  }, 30_000)

  test("a shared worker's requests are never sent", async () => {
    site.served.length = 0
    await site.visit('/worker', async session => {
      expect(session.refused).toMatchObject([{ method: 'WORKER', url: `${site.base}/worker.js` }])
      expect(session.hung).toBeGreaterThan(0)
    })
    expect(site.served).not.toContain('GET /worker.js')
    expect(site.served.filter(line => line.includes('worker-'))).toEqual([])
  }, 30_000)

  test.each<[string, boolean]>([
    ['third', true],
    ['tracker', false],
    ['socket', true],
    ['fetch', true],
    ['beacon', false],
    ['frame', false],
  ])(
    '/sends/%s: the page may hang on it: %s',
    async (page, hangs) => {
      site.served.length = 0
      await site.visit(`/sends/${page}`, async session => expect(session.hung > 0).toBe(hangs))
      expect(posts()).toEqual([])
    },
    30_000,
  )

  test.each(['script', 'module', 'blob', 'early', 'frame', 'made-frame', 'drawing'])(
    'a worker made by /works/%s never runs: neither its socket nor what it asks gets out',
    async kind => {
      site.served.length = 0
      await site.visit(`/works/${kind}`, async session => {
        await session.page.waitForTimeout(700)
        if (kind === 'drawing') return
        expect(session.refused).toMatchObject([{ method: 'WORKER', rule: 'worker' }])
        expect([session.hung, session.hungFrames.size]).toEqual(kind.endsWith('frame') ? [0, 1] : [1, 0])
      })
      expect(site.served.filter(line => /socket-worker|live|asked/.test(line))).toEqual([])
    },
    30_000,
  )

  test('a price only a POST loads is something the page hangs on', async () => {
    await site.visit('/posted', async session => expect(session.hung).toBe(1))
  }, 30_000)

  test('a ping and a beacon are never sent', async () => {
    site.served.length = 0
    await site.visit('/ping', async session => {
      await click(session, 'Track', 'button')
      await click(session, 'Prices')
      expect(session.page.url()).toBe(`${site.base}/T1/pricing.html`)
    })
    expect(posts()).toEqual([])
    expect(site.served.filter(line => /pinged|beaconed/.test(line))).toEqual([])
  }, 30_000)

  test('a meta refresh to a barred address is stopped', async () => {
    site.served.length = 0
    await site.visit('/refresh', async session => {
      await session.page.waitForTimeout(500)
      expect(rules(session)).toContain('address')
    })
    expect(site.served.filter(line => line.includes('logout'))).toEqual([])
  }, 30_000)

  test('a download saves nothing and the page stays', async () => {
    await site.visit('/download', async session => {
      await click(session, 'Price list')
      expect(session.page.url()).toBe(`${site.base}/download`)
    })
  }, 30_000)

  test('a new window: the link opens in the same page, a popup gets nothing', async () => {
    site.served.length = 0
    await site.visit('/booking/windows.html', async session => {
      await click(session, 'Open offer', 'button')
      expect(session.refused).toMatchObject([{ rule: 'new-window', url: `${site.base}/booking/popup.html` }])
      expect((await click(session, 'Our form')).result).toBe('opened')
      expect(session.page.url()).toBe(`${site.base}/booking/signup.html`)
    })
    expect(site.served).not.toContain('GET /booking/popup.html')
  }, 30_000)

  test('a link is read as the browser resolves it, and one that is none is refused', async () => {
    await site.visit('/booking/based.html', async session => {
      expect((await open(session, '/T1/pricing.html')).result).toBe('opened')
    })
    await site.visit('/broken', async session => {
      for (const name of ['Broken link', 'Drawn link']) expect((await click(session, name)).result).toBe('refused: not a web page')
      expect((await open(session, 'http://[x/')).result).toBe('refused: there is no such link on this page')
    })
  }, 30_000)

  test('a send button, and typing anything but goal words into a search field', async () => {
    site.served.length = 0
    await site.visit(
      '/T5/index.html',
      async session => {
        const type = async (role: string, name: string, text: string) => {
          const seen = await snapshot(session.page)
          const acted = await act(session, seen, { tool: 'type', ref: refOf(seen, role, name), text })
          await settle(session.page)
          return acted
        }
        expect((await type('textbox', 'Password', 'hours')).result).toBe('refused: only a search field is typed into')
        expect((await type('searchbox', 'Search', 'admin password')).result).toBe('refused: only words of the goal are typed')
        expect(await type('searchbox', 'Search', 'ＯＰＥＮＩＮＧ, "hours"!')).toMatchObject({ result: 'typed', typed: 'opening hours' })
      },
      { goal: 'Find the opening hours' },
    )
    expect(site.served).toContain('GET /T5/search.html?q=opening+hours')
    await site.visit('/T4/index.html', async session => {
      await click(session, 'Contact')
      expect((await click(session, 'Send', 'button')).result).toBe('refused: its name says "send"')
    })
  }, 30_000)

  test("the guard refuses a private address the allowance doesn't cover, as a link and as a picture", async () => {
    await closeBrowser()
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
    site.served.length = 0
    try {
      await site.visit('/pixel', async session => {
        expect(session.refused).toMatchObject([{ why: expect.stringContaining('a private or reserved address') }])
        expect((await open(session, 'http://169.254.169.254/')).refusal).toBeDefined()
      })
      expect(site.served).not.toContain('GET /private.png')
    } finally {
      restore()
      await closeBrowser()
    }
  }, 40_000)
})
