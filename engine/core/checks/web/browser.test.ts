import { afterAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { canLaunch, capture, closeBrowser, launchOptions, sharedBrowser, visit, withoutPaths } from './browser.ts'
import { closeBrowser as closeAsExported } from '../index.ts'
import { runCheck } from '../kinds/index.ts'
import { inRun } from '../scan-run.ts'
import { alias, authorize, CHECK_HEADER, checkedSite } from '../expect.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { Env, setEnv } from '../../env/index.ts'
import * as guard from '../../guard/index.ts'

// a real browser: loading a page, letting it settle and probing it takes seconds
setDefaultTimeout(60_000)
const available = await canLaunch()
if (!available)
  console.warn('browser.test.ts: skipped, no Chromium could be launched (bunx playwright-core install chromium-headless-shell, or set STANDARDS_CHROMIUM)')

// One site on localhost; 127.0.0.1 on the same port is "another site": a third party, and a stand-in for a tracker's
// collect endpoint (`/g/collect?tid=G-…` is Google Analytics on any host, server-side tagging included).
const big = `/* ${'x'.repeat(60_000)} */`
let bypassSeen = ''
/** `host/path` of each request, with the CHECK_HEADER it carried. */
const tokenSeen: string[] = []
let loadingNow = 0
let sharedLoads = 0
let mostAtOnce = 0
const server = loopback({
  async fetch(request) {
    const { pathname, port, host } = new URL(request.url)
    tokenSeen.push(`${host}${pathname}=${request.headers.get(CHECK_HEADER) ?? ''}`)
    if (pathname === '/slow') {
      mostAtOnce = Math.max(mostAtOnce, ++loadingNow)
      await Bun.sleep(300)
      loadingNow--
      return new Response('<!doctype html><title>slow</title>', { headers: { 'content-type': 'text/html' } })
    }
    const html = (body: string) =>
      new Response(`<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`, { headers: { 'content-type': 'text/html' } })
    if (pathname === '/big.js') return new Response(big, { headers: { 'content-type': 'text/javascript' } })
    if (pathname === '/g/collect') return new Response(new Uint8Array([71, 73, 70]), { headers: { 'content-type': 'image/gif' } })
    if (pathname === '/') {
      return html(`
        <main><h1>Home</h1>
        <img src="/logo.png" width="10" height="10">
        <a href="/a" id="good" style="outline:none" onfocus="this.style.background='yellow'" onblur="this.style.background=''">Good focus</a>
        <a href="/b" id="bad" style="outline:none">Bad focus</a>
        </main>
        <script src="/big.js"></script>
        <script>
          document.cookie = '_ga=GA1.1.123; path=/'
          document.cookie = 'session=abc; path=/'
          new Image().src = 'http://127.0.0.1:${port}/g/collect?v=2&tid=G-TEST&gcs=G111'
          console.error('boom')
          setTimeout(() => { throw new Error('late') }, 10)
        </script>`)
    }
    if (pathname === '/shared') {
      sharedLoads++
      return html('<main><h1>Shared</h1><img src="/logo.png" width="10" height="10"></main>')
    }
    if (pathname === '/preview') {
      bypassSeen = request.headers.get('x-vercel-protection-bypass') ?? ''
      return html('<img src="https://www.prod.example/logo.png">')
    }
    if (pathname === '/checked') return html(`<img src="/hop.png"><img src="http://127.0.0.1:${port}/logo.png">`)
    if (pathname === '/hop.png' || pathname === '/away') return Response.redirect(`http://127.0.0.1:${port}${pathname === '/away' ? '/' : '/logo.png'}`, 302)
    if (pathname === '/logo.png') return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } })
    return new Response('nope', { status: 404 })
  },
})
afterAll(async () => {
  server.stop(true)
  await closeBrowser()
})
const base = `http://localhost:${server.port}`

describe.skipIf(!available)('visit', () => {
  test('collects requests with sizes and parties, cookies before interaction, console errors, axe and focus stops', async () => {
    const v = await visit(`${base}/`, { viewport: 'desktop', axe: true, tabs: 3 })
    expect(v.status).toBe(200)
    const script = v.requests.find(r => r.url.endsWith('/big.js'))
    expect(script).toMatchObject({ type: 'script', thirdParty: false, mime: 'text/javascript' })
    expect(script!.bytes).toBeGreaterThan(60_000)
    expect(v.requests.find(r => r.url.includes('/g/collect'))).toMatchObject({ thirdParty: true, tracker: 'Google Analytics', interacted: false })
    expect(v.cookies).toContainEqual({ name: '_ga', domain: 'localhost', tracking: 'Google Analytics' })
    expect(v.cookies).toContainEqual({ name: 'session', domain: 'localhost' })
    expect(v.console).toContain('boom')
    expect(v.console).toContain('Uncaught Error: late')
    expect(v.axe?.map(violation => violation.id)).toContain('image-alt')
    const [first, second, third] = v.keyboard!
    expect(first).toMatchObject({ tag: 'a', text: 'Good focus', href: '/a', shown: true, changes: true })
    expect(second).toMatchObject({ tag: 'a', text: 'Bad focus', changes: false })
    // past the last link, focus leaves the page
    expect(third).toMatchObject({ none: true })
  })

  test('on a preview: production URLs are read from it, with its bypass header', async () => {
    authorize(base, { 'x-vercel-protection-bypass': 'secret' })
    const unalias = alias('https://www.prod.example', base)
    try {
      const v = await visit(`${base}/preview`, { viewport: 'mobile' })
      expect(bypassSeen).toBe('secret')
      expect(v.requests.find(r => r.url.endsWith('/logo.png'))).toMatchObject({ status: 200, thirdParty: false, mime: 'image/png' })
    } finally {
      unalias()
      authorize(base, {})
    }
  })

  test("an asset's bypass secret goes to the checked site's pages, never to another origin, a redirect to one included", async () => {
    checkedSite(`${base}/`, 'test-bypass-token')
    try {
      tokenSeen.length = 0
      const v = await visit(`${base}/checked`, { viewport: 'mobile' })
      expect(v.status).toBe(200)
      expect(tokenSeen).toContain(`${new URL(base).host}/checked=test-bypass-token`)
      const away = await visit(`${base}/away`, { viewport: 'mobile' })
      expect(away.final).toStartWith('http://127.0.0.1:')
      expect(tokenSeen).toContain(`${new URL(base).host}/away=test-bypass-token`)
      expect(tokenSeen.filter(seen => seen.startsWith('127.0.0.1')).length).toBeGreaterThan(1)
      expect(tokenSeen.filter(seen => seen.startsWith('127.0.0.1') && !seen.endsWith('='))).toEqual([])
    } finally {
      // an empty secret is none: the tests after this one check the site without it
      checkedSite(`${base}/`, '')
    }
  })

  test('loads at most two pages of one site at once', async () => {
    await Promise.all(Array.from({ length: 5 }, () => visit(`${base}/slow`, { viewport: 'mobile' })))
    expect(mostAtOnce).toBe(2)
  })

  test('a page that does not answer is an error, not a throw', async () => {
    const v = await visit('http://127.0.0.1:1/', { viewport: 'mobile' })
    expect(v.error).toBeTruthy()
  })
})

const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as unknown as Business
const run = (check: unknown, url = `${base}/`) =>
  runCheck({ business, asset: { id: 'site', kind: 'website', url } as Asset, item: { key: 'x/y', dir: '.', check: Check.parse(check) } as LoadedItem })

describe.skipIf(!available)('browser check', () => {
  test('generic expectations name what fails, per page', async () => {
    const outcome = await run({
      kind: 'browser',
      viewport: 'desktop',
      expect: [{ axe: {} }, { console: { ignore: 'late' } }, { transfer: { js_kb: 50 } }, { trackers: { allow_cookies: '^_ga$' } }],
    })
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/: image-alt (critical) ×1')
    expect(outcome.evidence).toContain('1 console error: "boom"')
    expect(outcome.evidence).toMatch(/JS \d+ KB, over 50 KB/)
    expect(outcome.evidence).toContain('before any choice, requests to Google Analytics (127.0.0.1')
    expect(outcome.evidence).not.toContain('cookies _ga')
    expect(outcome.evidence).toContain('(/; desktop)')
  })

  test('passes what holds, with the numbers', async () => {
    const outcome = await run({ kind: 'browser', expect: [{ transfer: { total_kb: 1500 } }] })
    expect(outcome).toMatchObject({ state: 'pass', evidence: expect.stringMatching(/^\/: \d+ KB transferred, JS \d+ KB \(\/; mobile\)$/) })
  })

  test('axe items split the rules between them, and share one visit and one axe run per page', async () => {
    // the items of one check run
    await inRun(async () => {
      const images = await run({ kind: 'browser', pages: ['/shared'], viewport: 'desktop', expect: [{ axe: { rules: ['image-alt'] } }] })
      expect(images).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/shared: image-alt (critical) ×1') })
      const contrast = await run({ kind: 'browser', pages: ['/shared'], viewport: 'desktop', expect: [{ axe: { tags: ['wcag143'] } }] })
      expect(contrast).toMatchObject({ state: 'pass', evidence: 'no serious or critical axe violations tagged wcag143 (/shared; desktop)' })
      expect(await run({ kind: 'browser', pages: ['/shared'], viewport: 'desktop', expect: [{ axe: { impact: ['minor'] } }] })).toMatchObject({ state: 'pass' })
      expect(sharedLoads).toBe(1)
      // another viewport is another visit
      await run({ kind: 'browser', pages: ['/shared'], viewport: 'mobile', expect: [{ axe: { rules: ['image-alt'] } }] })
      expect(sharedLoads).toBe(2)
    })
  })

  test('a missing page fails', async () => {
    expect(await run({ kind: 'browser', pages: ['/gone'], expect: [{ console: {} }] })).toMatchObject({ state: 'fail', evidence: '/gone answered 404' })
  })
})

test.skipIf(!available)('closeBrowser, as the checks export it, closes a browser no check started', async () => {
  const shared = await sharedBrowser()
  await closeAsExported()
  expect(shared.isConnected()).toBe(false)
})

test.skipIf(!available)("a browser a script drives itself isn't closed by an earlier visit's idle wait", async () => {
  await visit(`${base}/`, { viewport: 'desktop' })
  const shared = await sharedBrowser()
  const context = await shared.newContext()
  // longer than the idle wait
  await Bun.sleep(2500)
  expect(shared.isConnected()).toBe(true)
  await context.close()
})

test.skipIf(!available)('a browser started while an earlier one still had a visit open closes when its own visits end', async () => {
  const visitFor = (ms: number) => visit(`${base}/`, { viewport: 'desktop', probe: () => Bun.sleep(ms) })
  const { promise: probing, resolve } = Promise.withResolvers<void>()
  const outlasting = visit(`${base}/`, { viewport: 'desktop', probe: async () => (resolve(), Bun.sleep(8000)) })
  await probing
  await closeBrowser()
  const next = visitFor(500)
  const second = await sharedBrowser()
  await next
  expect(second.isConnected()).toBe(true)
  // longer than the idle wait
  await Bun.sleep(4000)
  expect(second.isConnected()).toBe(false)
  await outlasting
})

describe.skipIf(!available)('capture', () => {
  test('writes a JPEG of the page in each viewport, and nothing for a page that answers an error', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'capture-'))
    try {
      for (const viewport of ['desktop', 'mobile'] as const) {
        const path = join(dir, `${viewport}.jpg`)
        expect(await capture(`${base}/`, viewport, path)).toEqual({ written: true, path })
        const bytes = new Uint8Array(await Bun.file(path).arrayBuffer())
        // a JPEG starts with FF D8 FF
        expect([...bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff])
      }
      // a picture left from an earlier run is not kept for a page that now answers an error
      const stale = join(dir, 'desktop.jpg')
      expect(await capture(`${base}/gone`, 'desktop', stale)).toEqual({ written: false, reason: 'the page answered 404' })
      expect(await Bun.file(stale).exists()).toBe(false)
      // stopped by its signal: says so, and writes nothing
      const shot = await capture(`${base}/`, 'desktop', stale, AbortSignal.timeout(50))
      expect(shot).toEqual({ written: false, reason: expect.stringMatching(/^stopped: its time ran out/) })
      expect(await Bun.file(stale).exists()).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('where no Chromium can be launched', () => {
  const at = (where: string) => `browserType.launch: Executable doesn't exist at ${where}`
  const paths = [
    '/home/me/.cache/ms-playwright/chromium-1/chrome',
    '/Users/John Smith/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'C:\\Users\\John Smith\\AppData\\Local\\ms-playwright\\chrome.exe',
    '~/bin/my chromium',
  ]

  test('what it says names no file or folder of this machine, however many spaces a path has', () => {
    for (const path of paths) expect([path, withoutPaths(at(path))]).toEqual([path, "browserType.launch: Executable doesn't exist at a path here"])
    expect(withoutPaths("Chromium distribution 'chrome' is not found at /Applications/Google Chrome.app/Contents/MacOS/Google Chrome")).toBe(
      "Chromium distribution 'chrome' is not found at a path here",
    )
    expect(withoutPaths('spawn /Users/John Smith/chrome ENOENT')).toBe('spawn a path here ENOENT')
    // any other message that still has one is said without it
    expect(withoutPaths('Failed to launch: /home/me/x crashed')).toBe('it could not be started')
    expect(withoutPaths('could not read C:\\Users\\me\\x')).toBe('it could not be started')
  })

  test('other text stays as it is, addresses included', () => {
    for (const text of [
      'See https://playwright.dev/docs/browsers for more',
      'it loaded file:///index.html and http://localhost:3000/a/b',
      'no Chromium: try `bunx playwright-core install chromium-headless-shell`, and 1/2 of them',
    ])
      expect(withoutPaths(text)).toBe(text)
  })

  test('Chromium is started with an allowlisted environment: no token, key or proxy password reaches a page it loads', async () => {
    await closeBrowser()
    const secrets = {
      GH_TOKEN: 'gho_fake',
      GITHUB_TOKEN: 'ghs_fake',
      NODE_AUTH_TOKEN: 'npm_fake',
      ANTHROPIC_API_KEY: 'sk-fake',
      ANTHROPIC_AUTH_TOKEN: 'sk-auth-fake',
      AWS_SECRET_ACCESS_KEY: 'aws-fake',
      HELD: `ghp_${'f'.repeat(36)}`,
      // a proxy value with an `@` in it, in any of its forms
      https_proxy: 'http://user:secret@proxy.example:3128',
      http_proxy: 'user:secret@proxy.example:3128',
      HTTPS_PROXY: 'http://token@proxy.example',
      all_proxy: 'http://user:p/ss@proxy.example',
      HTTP_PROXY: 'http=user:secret@p:1;https=p:2',
    }
    const undo = setEnv({ ...secrets, no_proxy: 'localhost', TZ: 'Europe/Bratislava', CHROME_DEVEL_SANDBOX: '/opt/chrome_sandbox' })
    const given: { [key: string]: string | number | boolean | undefined }[] = []
    const launch = spyOn(chromium, 'launch').mockImplementation(options => (given.push(options?.env ?? {}), Promise.reject(new Error('not started'))))
    try {
      await sharedBrowser().catch(() => {})
      expect(given.length).toBeGreaterThan(0)
      for (const env of given) {
        expect([env.PATH, env.no_proxy, env.TZ]).toEqual([Env.shape.PATH.parse(process.env.PATH), 'localhost', 'Europe/Bratislava'])
        expect(env.CHROME_DEVEL_SANDBOX).toBe('/opt/chrome_sandbox')
        for (const name of Object.keys(secrets)) expect(env[name], name).toBeUndefined()
      }
    } finally {
      launch.mockRestore()
      undo()
      await closeBrowser()
    }
  })

  test('Chromium starts with its own sandbox, unless STANDARDS_CHROMIUM_NO_SANDBOX=1 says the container is the boundary', async () => {
    const off = setEnv({ STANDARDS_CHROMIUM_NO_SANDBOX: '0' })
    try {
      expect((await launchOptions()).chromiumSandbox).toBe(true)
    } finally {
      off()
    }
    const on = setEnv({ STANDARDS_CHROMIUM_NO_SANDBOX: '1' })
    try {
      expect((await launchOptions()).chromiumSandbox).toBe(false)
    } finally {
      on()
    }
    const wrong = setEnv({ STANDARDS_CHROMIUM_NO_SANDBOX: 'yes' })
    try {
      await expect(launchOptions()).rejects.toThrow('STANDARDS_CHROMIUM_NO_SANDBOX')
    } finally {
      wrong()
    }
  })

  // as Playwright 1.65 says it (its own text replaces Chromium's log), and as Chromium says it with a setuid helper
  const SANDBOX_FAILURES = [
    [
      "Playwright's text",
      "browserType.launch: Chromium sandboxing failed!\n================================\nTo avoid the sandboxing issue, do either of the following:\n  - (preferred): Configure your environment to support sandboxing\n  - (alternative): Launch Chromium without sandbox using 'chromiumSandbox: false' option\n================================",
    ],
    [
      'no user namespaces',
      'browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[pid=7][err] [7:7:1221/120000.000000:FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox! Update your kernel or see https://chromium.googlesource.com/chromium/src/+/main/docs/linux/suid_sandbox_development.md',
    ],
    [
      'a setuid helper not set up',
      "browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[pid=7][err] [7:7:1221/120000.000000:FATAL:setuid_sandbox_host.cc(158)] The SUID sandbox helper binary was found, but is not configured correctly. Rather than run without sandboxing I'm aborting now.",
    ],
    [
      'no setuid helper',
      'browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[pid=7][err] [7:7:1221/120000.000000:FATAL:setuid_sandbox_host.cc(163)] The SUID sandbox helper binary is missing: /opt/chrome/chrome-sandbox Aborting now.',
    ],
  ] as const

  for (const [why, failure] of SANDBOX_FAILURES)
    test(`where its sandbox can’t start (${why}), no Chromium starts without it, and the error names the setting`, async () => {
      await closeBrowser()
      const undo = setEnv({ STANDARDS_CHROMIUM_NO_SANDBOX: '0' })
      const sandboxes: unknown[] = []
      const launch = spyOn(chromium, 'launch').mockImplementation(options => {
        sandboxes.push(options?.chromiumSandbox)
        // the first says why; the others fail for reasons of their own, which mustn't hide it
        return Promise.reject(new Error(sandboxes.length === 1 ? failure : "browserType.launch: Executable doesn't exist at /x"))
      })
      try {
        const error = await visit('http://localhost:9/', { viewport: 'desktop' }).catch((error: Error) => error.message)
        expect(String(error)).toStartWith("Chromium's own sandbox couldn't start here")
        expect(String(error)).toContain('STANDARDS_CHROMIUM_NO_SANDBOX=1')
        expect(sandboxes.length).toBeGreaterThan(1)
        expect(sandboxes.every(sandbox => sandbox === true)).toBe(true)
      } finally {
        launch.mockRestore()
        undo()
        await closeBrowser()
      }
    })

  test('a guard that can’t start is said as itself, and no Chromium is started without it', async () => {
    await closeBrowser()
    const undo = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
    const proxy = spyOn(guard, 'guardProxy').mockImplementation(() => Promise.reject(new Error('no port')))
    const launch = spyOn(chromium, 'launch')
    try {
      await expect(sharedBrowser()).rejects.toThrow(/^no port$/)
      expect(launch).not.toHaveBeenCalled()
    } finally {
      proxy.mockRestore()
      launch.mockRestore()
      undo()
      await closeBrowser()
    }
  })

  test("a screenshot is none, and says why without this machine's paths; a check is an error that says the same", async () => {
    await closeBrowser()
    const launch = spyOn(chromium, 'launch').mockImplementation(() => Promise.reject(new Error(at(paths[1]!))))
    const dir = await mkdtemp(join(tmpdir(), 'standards-no-chromium-'))
    try {
      const shot = await capture('http://localhost:9/', 'desktop', join(dir, 'desktop.jpg'))
      expect(shot).toEqual({ written: false, reason: expect.stringContaining('no Chromium could be launched') })
      expect([JSON.stringify(shot).includes('Smith'), JSON.stringify(shot).includes('a path here')]).toEqual([false, true])
      await expect(visit('http://localhost:9/', { viewport: 'desktop' })).rejects.toThrow(/^no Chromium could be launched[^/]*$/)
    } finally {
      launch.mockRestore()
      await closeBrowser()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('one that started before and fails now is said the same way, and tried once', async () => {
    await closeBrowser()
    // one starts, whatever is installed here, and is closed again
    const started = { close: async () => {}, isConnected: () => true, on: () => {} } as unknown as Awaited<ReturnType<typeof chromium.launch>>
    const launch = spyOn(chromium, 'launch').mockImplementation(() => Promise.resolve(started))
    try {
      expect(await sharedBrowser()).toBe(started)
      await closeBrowser()
      const tried: string[] = []
      launch.mockImplementation(options => (tried.push(JSON.stringify([options?.executablePath, options?.channel])), Promise.reject(new Error(at(paths[1]!)))))
      const error = await visit('http://localhost:9/', { viewport: 'desktop' }).catch((error: Error) => error.message)
      expect([String(error).includes('Smith'), String(error).startsWith('no Chromium could be launched')]).toEqual([false, true])
      expect(new Set(tried).size).toBe(tried.length)
    } finally {
      launch.mockRestore()
      await closeBrowser()
    }
  })
})
