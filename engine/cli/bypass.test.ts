// `standards scan --check-bypass`: a site behind a firewall is scanned with the owner's secret, and the secret stays with
// the site. Everything the command asks of anyone is recorded: local servers stand in for the site, for the hosts it
// redirects to and loads from, and for the AI judge, with the private-address guard on.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { createSecureServer, type Http2SecureServer } from 'node:http2'
import { type AddressInfo, connect, createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { env } from '../core/env/index.ts'
import type { ScanReport } from '../core/report/index.ts'

const CLI = join(import.meta.dir, 'standards.ts')
const SECRET = '5ecre7ForTheFirewall0123456789ab'

/** A Chromium to wrap: the one this playwright-core expects, else any its registry has. */
function chromiumPath() {
  const set = env().STANDARDS_CHROMIUM
  if (set) return set
  if (existsSync(chromium.executablePath())) return chromium.executablePath()
  const registry = env().PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright')
  if (!existsSync(registry)) return undefined
  for (const folder of readdirSync(registry).filter(name => name.startsWith('chromium_headless_shell')))
    for (const inner of readdirSync(join(registry, folder)).filter(name => name.startsWith('chrome')))
      for (const exe of ['chrome-headless-shell', 'headless_shell'])
        if (existsSync(join(registry, folder, inner, exe))) return join(registry, folder, inner, exe)
}
const browser = chromiumPath()
const ready = !!browser && Bun.which('openssl') !== null
if (!ready) console.warn('standards scan --check-bypass: skipped, no Chromium or no openssl')

interface Asked {
  scheme: string
  host: string
  path: string
  secret: boolean
  /** by a browser rather than by the checker's own requests */
  browser: boolean
  referer: string | null
}
let asked: Asked[] = []
let dir = ''
let secure: Bun.Server<undefined>
let plain: Bun.Server<undefined>
/** One port for both schemes, as a site's address has no port: what starts a TLS handshake goes to `secure`, the rest to `plain`. */
let both: Server
let throughBoth = false
/** other.test over HTTP/2, and what it was sent. */
let streams: Http2SecureServer
const streamed: string[] = []
/** Prints its visitors' request headers on the home page. */
let echoes = false
/** Serves its home page to everybody over plain HTTP. */
let open = false

const HOSTS = ['shop.test', 'www.shop.test', 'other.test', 'cdn.test', 'inner.test']
const portOfBoth = () => (both.address() as AddressInfo).port
const at = (host: string, path = '/', scheme = 'https') => `${scheme}://${host}:${throughBoth ? portOfBoth() : secure.port}${path}`

async function answer(request: Request, scheme: string) {
  const url = new URL(request.url)
  const host = (request.headers.get('host') ?? '').split(':')[0]!
  const given = request.headers.get('x-standards-check')
  const everything = `${url.href} ${JSON.stringify([...request.headers])} ${await request.text()}`
  asked.push({
    scheme,
    host,
    path: url.pathname,
    secret: everything.includes(SECRET),
    browser: /Chrome.*just-standards/.test(request.headers.get('user-agent') ?? ''),
    referer: request.headers.get('referer'),
  })
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } })
  const html = (body: string, head = '') =>
    new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cars</title>${head}</head><body>${body}</body></html>`, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  if (!/(^|\.)shop\.test$/.test(host))
    return url.pathname.endsWith('.js') ? new Response('1', { headers: { 'content-type': 'text/javascript' } }) : html('<h1>Elsewhere</h1>')
  // the firewall: plain HTTP is sent to HTTPS, and nobody without the secret gets further
  // but for one page it serves to everybody, with a frame that isn't
  if (scheme === 'http' && open && url.pathname === '/') return html(`<h1>Open</h1><iframe src="${at('shop.test', '/fleet')}" title="Fleet"></iframe>`)
  if (scheme === 'http') return redirect(at(host, url.pathname))
  if (given !== SECRET || request.headers.get('x-vercel-protection-bypass') !== SECRET)
    return new Response('who are you?', { status: 403, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' } })
  const times = asked.filter(one => one.path === url.pathname && one.host === host).length
  // an item's `/` is under the scanned path
  switch (url.pathname.replace(/(.)\/$/, '$1')) {
    case '/':
      return html(
        `<h1>Car hire ${echoes ? `for ${given}` : 'in Bratislava'}</h1><p>Book a car in a minute.</p>
<a href="/fleet">Fleet</a> <a href="/away">Away</a> <a href="/turns">Turns</a> <a href="/inner">Inner</a> <a href="/plain">Plain</a> <a href="${at('www.shop.test', '/fleet')}">www</a>
<img src="/away.png" alt="Elsewhere"><img src="${at('cdn.test', '/car.png')}" alt="A car"><iframe src="/away" title="Away"></iframe><iframe src="${at('other.test', '/frame')}" title="Other"></iframe>
<script src="/away.js"></script><script src="${at('cdn.test', '/lib.js')}"></script><script src="/own.js"></script>
<img src="${at('inner.test', '/private.png')}" alt="Private"><iframe src="/turns" title="Turns"></iframe><iframe src="/told" title="Told"></iframe><a href="/told">Told</a> <a href="/pixel">Pixel</a>`,
      )
    // a page with nothing wrong, a service worker and a WebSocket
    case '/quiet':
      return html(
        "<h1>Quiet</h1><script src=/quiet.js></script><script>navigator.serviceWorker.register('/sw.js').then(found => found.scope)\nnew WebSocket('wss://' + location.host + '/live').onerror = () => console.error('the live prices are gone')</script>",
        '<link rel="icon" href="data:,">',
      )
    case '/quiet.js':
    case '/sw.js':
      return new Response('1', { headers: { 'content-type': 'text/javascript' } })
    // what a page's HTML doesn't say
    case '/shadow':
      return html(
        `<div></div><script>document.querySelector('div').attachShadow({ mode: 'open' }).innerHTML = '<p>' + atob('${btoa(given)}') + '</p>'</script>`,
      )
    case '/field':
      return html(`<input><script>document.querySelector('input').value = atob('${btoa(given)}')</script>`)
    case '/cut':
      return html(`<h1>${given.slice(0, 20)}…</h1>`)
    // the site writes the secret into another host's address
    case '/told':
      return redirect(at('other.test', `/told?by=${given}`))
    // into its own address, which the page then gives whoever it loads from
    case '/self':
      return redirect(`/mine?by=${given}`)
    case '/mine':
      return html(`<h1>Mine</h1><img src="${at('cdn.test', '/mine.png')}" alt="">`, '<meta name="referrer" content="unsafe-url">')
    case '/push':
      return html(
        `<h1>Push</h1><script>history.pushState(null, '', '?by=' + atob('${btoa(given)}')); new Image().src = '${at('cdn.test', '/push.png')}'</script>`,
        '<meta name="referrer" content="unsafe-url">',
      )
    case '/split':
      return html(
        `<h1>${given
          .match(/.{1,8}/g)!
          .map(part => `<b>${part}</b>`)
          .join('')}</h1>`,
      )
    case '/lines':
      return html(`<h1>${[...given].map(letter => `<div>${letter}</div>`).join('')}</h1>`)
    case '/post':
      return html(
        `<h1>Post</h1><script>fetch('${at('other.test', '/post')}', { method: 'POST', mode: 'no-cors', body: atob('${btoa(given)}') }).catch(() => {})</script>`,
      )
    // nothing wrong with them: a frame further down that hasn't loaded, and an element that throws when asked for its value
    case '/lazy':
      return html(`<h1>Lazy</h1><div style="height:20000px"></div><iframe loading="lazy" src="${at('other.test', '/map')}" title="Map"></iframe>`)
    case '/odd':
      return html(
        `<odd-one>Odd</odd-one><script>customElements.define('odd-one', class extends HTMLElement { get value() { throw new Error('no') } })</script>`,
      )
    // the page breaks what reads it, so what its shadow root shows isn't known
    case '/unreadable':
      return html(
        `<div></div><script>document.querySelector('div').attachShadow({ mode: 'open' }).innerHTML = '<p>' + atob('${btoa(given)}') + '</p>'
Document.prototype.querySelectorAll = () => { throw new Error('no') }</script>`,
      )
    // a body Chromium keeps to itself: one that streams, which it sends over HTTP/2 alone
    case '/stream':
      return html(
        `<h1>Stream</h1><script>const sent = new TransformStream(); const writer = sent.writable.getWriter()
writer.write(new TextEncoder().encode(atob('${btoa(given)}'))); writer.close()
fetch('https://other.test:${(streams.address() as AddressInfo).port}/stream', { method: 'POST', body: sent.readable, duplex: 'half' }).catch(() => {})</script>`,
      )
    // opens a window of its own as it loads
    case '/popup':
      return html(`<h1>Popup</h1><script>addEventListener('load', () => open('${at('shop.test', '/opened')}', '_blank', 'width=300,height=300'))</script>`)
    case '/pixel':
      return html(`<h1>Pixel</h1><img src="${at('cdn.test', `/pixel?by=${given}`)}" alt="">`)
    case '/robots.txt':
      return new Response(`User-agent: *\nAllow: /\nSitemap: ${at('shop.test', '/sitemap.xml')}`, { headers: { 'content-type': 'text/plain' } })
    case '/sitemap.xml':
      return new Response(`<urlset>${['/', '/fleet', '/away', '/turns'].map(path => `<url><loc>${at('shop.test', path)}</loc></url>`).join('')}</urlset>`, {
        headers: { 'content-type': 'application/xml' },
      })
    case '/fleet':
      return html('<h1>Fleet</h1><a href="/">Home</a>')
    case '/own.js':
      return new Response("fetch('/api', { method: 'POST', body: 'x' }); fetch('/away', { mode: 'no-cors' })", {
        headers: { 'content-type': 'text/javascript' },
      })
    case '/api':
      return Response.json({ ok: true })
    case '/away':
    case '/away.png':
    case '/away.js':
      return redirect(at('other.test', `/landed${url.pathname}`))
    case '/inner':
      return redirect(at('inner.test', '/private'))
    case '/plain':
      return redirect(`http://shop.test:${plain.port}/fleet`)
    case '/turns':
      // a page at first, then elsewhere: whoever looked first where it leads was told it stays
      return times % 2 ? html('<h1>Turns</h1>') : redirect(at('other.test', '/turned'))
    // a site with something for a journey to do
    case '/walk':
      return html('<h1>Walk</h1><a href="/walk/prices">Prices</a>')
    case '/walk/prices':
      return html('<h1>Prices</h1><p>A car costs 29 € a day.</p>')
    default:
      return new Response('not found', { status: 404 })
  }
}

beforeAll(async () => {
  if (!ready) return
  dir = await mkdtemp(join(tmpdir(), 'standards-bypass-'))
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
  const names = HOSTS.map(host => `DNS:${host}`).join(',')
  const made = Bun.spawnSync(
    [
      'openssl',
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      '/CN=shop.test',
      '-addext',
      `subjectAltName=${names}`,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stderr: 'pipe' },
  )
  if (made.exitCode !== 0) throw new Error(made.stderr.toString())
  secure = Bun.serve({ port: 0, idleTimeout: 60, tls: { key: Bun.file(key), cert: Bun.file(cert) }, fetch: request => answer(request, 'https') })
  plain = Bun.serve({ port: 0, idleTimeout: 60, fetch: request => answer(request, 'http') })
  both = createServer(socket => {
    socket.on('error', () => socket.destroy())
    socket.once('data', first => {
      const target = connect((first[0] === 0x16 ? secure : plain).port as number, 'localhost', () => {
        target.write(first)
        socket.pipe(target).pipe(socket)
      })
      target.on('error', () => socket.destroy())
      socket.on('close', () => target.destroy())
    })
  })
  await new Promise<void>(listening => both.listen(0, listening))
  streams = createSecureServer({ key: await Bun.file(key).text(), cert: await Bun.file(cert).text() }, async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    streamed.push(`${request.method} ${body}`)
    response.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' })
    response.end()
  })
  await new Promise<void>(listening => streams.listen(0, listening))
  // every name of the test is this machine, and no other name exists
  await Bun.write(
    join(dir, 'names.ts'),
    `require('node:dns/promises').lookup = async host => {
  if (${JSON.stringify(HOSTS)}.includes(host)) return [{ address: '127.0.0.1', family: 4 }]
  throw Object.assign(new Error('getaddrinfo ENOTFOUND ' + host), { code: 'ENOTFOUND' })
}\n`,
  )
  const program = async (name: string, script: string) => {
    await Bun.write(join(dir, name), `#!/bin/sh\n${script}`)
    await chmod(join(dir, name), 0o755)
  }
  // what the programs the scan starts are given, kept to be searched: their arguments, their environment, their input
  await program('chromium', `{ env; echo "$@"; } >> "${dir}/given"\nexec "${browser}" --ignore-certificate-errors "$@"\n`)
  const verdict = { is_error: false, result: '', total_cost_usd: 0.001, structured_output: { state: 'fail', evidence: 'No offer.', quote: '', source: '' } }
  await program(
    'claude',
    `[ "$1" = --version ] && echo '2.1.299 (Claude Code)' && exit\n{ env; echo "$@"; cat; echo judged; } >> "${dir}/given"\necho '${JSON.stringify(verdict)}'\n`,
  )
})
afterAll(async () => {
  if (!ready) return
  both.close()
  streams.close()
  secure.stop(true)
  plain.stop(true)
  await rm(dir, { recursive: true, force: true })
})

async function scanned(args: string[], path = '/', scheme = 'https') {
  asked = []
  await rm(join(dir, 'given'), { force: true })
  const proc = Bun.spawn(['bun', '--preload', join(dir, 'names.ts'), CLI, 'scan', at('shop.test', path, scheme), '--json', '--stream', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      // the guard is on, and lets through the names that play the public web: inner.test is a private address
      STANDARDS_PRIVATE_HOSTS: HOSTS.filter(host => host !== 'inner.test').join(','),
      NODE_EXTRA_CA_CERTS: join(dir, 'cert.pem'),
      STANDARDS_CHROMIUM: join(dir, 'chromium'),
      STANDARDS_CLAUDE_BIN: join(dir, 'claude'),
      STANDARDS_AI_RUN_USD: '1',
      STANDARDS_SITE_GAP_MS: '0',
      STANDARDS_RETRY_MS: '10',
      STANDARDS_SECRET_CHECK_BYPASS: SECRET,
    },
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  expect({ code, stderr: code ? stderr : '' }).toEqual({ code: 0, stderr: '' })
  const programs = Bun.file(join(dir, 'given'))
  const given = (await programs.exists()) ? await programs.text() : ''
  return { stdout, stderr, given, report: JSON.parse(stdout.trim().split('\n').at(-1)!) as ScanReport }
}

/** Who was given the secret, by scheme and host; anyone else was asked without it. */
const told = () => [...new Set(asked.filter(one => one.secret).map(one => `${one.scheme} ${one.host}`))].sort()
const stateOf = (report: ScanReport, item: string) => report.findings.find(finding => finding.item === item)?.state

describe.skipIf(!ready)('standards scan --check-bypass', () => {
  test('the walk of a journey gets past the firewall too, and tells the secret to nobody else', async () => {
    const out = join(dir, 'walk')
    const { stdout, given, report } = await scanned(['--check-bypass', '--item', 'seo/one-h1', '--journey', out], '/walk')
    // the stand-in judge answers no action, so the walk ends with no finding, having read the site
    expect(report.journey).toMatchObject({ task: 'price', state: 'unclear' })
    expect(asked.filter(one => one.path === '/walk' && one.browser && one.secret).length).toBeGreaterThan(0)
    expect(told()).toEqual(['https shop.test'])
    const kept = await Bun.file(join(out, 'price', '1', 'steps.json')).text()
    for (const text of [stdout, given, kept]) expect(text).not.toContain(SECRET.slice(0, 12))
  }, 60_000)

  test('a full scan gets past the firewall, and the secret goes to the site over HTTPS and to nobody else', async () => {
    const shots = join(dir, 'shots')
    const { stdout, stderr, given, report } = await scanned(['--check-bypass', '--screenshot', shots])
    // the site was read: by requests and in the browser
    expect(report.findings.some(finding => finding.reason === 'refused')).toBe(false)
    expect(stateOf(report, 'seo/one-h1')).toBe('met')
    expect(stateOf(report, 'accessibility/contrast')).toBe('met')
    expect(stateOf(report, 'ai-visibility/reachable')).toBe('manual')
    expect(await Bun.file(join(shots, 'desktop.jpg')).exists()).toBe(true)
    // the page's own files and calls too
    for (const path of ['/own.js', '/api']) expect(asked.filter(one => one.path === path && one.browser && one.secret).length).toBeGreaterThan(0)

    expect(told()).toEqual(['https shop.test', 'https www.shop.test'])
    // each trap was walked into: where the site redirects and what it loads, by requests and by the browser
    const reached = (host: string, path: RegExp, by: boolean) => asked.some(one => one.host === host && path.test(one.path) && one.browser === by)
    expect(reached('other.test', /^\/landed\/away$/, false)).toBe(true)
    for (const [host, path] of [
      ['other.test', /^\/landed\/away$/],
      ['other.test', /^\/landed\/away\.(png|js)$/],
      ['other.test', /^\/turned$/],
      ['other.test', /^\/frame$/],
      ['cdn.test', /^\/lib\.js$/],
    ] as const)
      expect([host, path, reached(host, path, true)]).toEqual([host, path, true])
    expect(asked.some(one => one.scheme === 'http')).toBe(true)
    // written into another host's address: walked into by the browser, whose request `told` would name, and by requests, which blank it
    expect(asked.some(one => one.path === '/told' && one.host === 'shop.test' && one.browser)).toBe(true)
    expect(reached('other.test', /^\/told$/, false)).toBe(true)
    // another host learns as much of where a visitor came from as from any browser: the origin
    for (const { referer } of asked.filter(one => one.host === 'other.test' && one.browser)) expect([null, at('shop.test')]).toContain(referer)
    expect(asked.some(one => one.path === '/own.js' && one.referer === at('shop.test'))).toBe(true)
    // the guard covers every request, this way too
    expect(asked.filter(one => one.host === 'inner.test')).toEqual([])

    expect(given).toContain('judged')
    for (const text of [stdout, stderr, given]) expect(text).not.toContain(SECRET)
  }, 300_000)

  test('a site that prints its request headers puts the secret in no result, no prompt and no picture', async () => {
    echoes = true
    try {
      const shots = join(dir, 'echoed')
      const { stdout, stderr, given, report } = await scanned(['--check-bypass', '--screenshot', shots])
      for (const text of [stdout, stderr, given]) for (const part of [SECRET, SECRET.slice(0, 12), SECRET.slice(-12)]) expect(text).not.toContain(part)
      expect(given).toContain('judged')
      expect(stderr).toContain('no desktop screenshot: the page shows its visitors their request headers')
      expect(await Bun.file(join(shots, 'desktop.jpg')).exists()).toBe(false)
      // what a browser would have read of that page couldn't be measured; never met
      expect(stateOf(report, 'accessibility/contrast')).toBe('couldnt_measure')
      expect(told()).toEqual(['https shop.test', 'https www.shop.test'])
    } finally {
      echoes = false
    }
  }, 300_000)

  test("a service worker and a WebSocket, which can't be given the secret, make no error of the site's", async () => {
    const { report } = await scanned(['--check-bypass', '--item', 'content/no-console-errors'], '/quiet')
    expect(asked.some(one => one.path === '/quiet.js' && one.secret)).toBe(true)
    expect(asked.filter(one => one.path === '/live')).toEqual([])
    expect(report.findings.map(finding => `${finding.item} ${finding.state} ${finding.evidence}`)).toEqual([expect.stringContaining('no-console-errors met')])
  }, 60_000)

  test.each(['/shadow', '/field', '/cut', '/pixel', '/self', '/push', '/split', '/lines', '/unreadable'])(
    'a page that shows or tells the secret another way (%s) is not pictured, and tells nobody',
    async path => {
      const shots = join(dir, `shots${path}`)
      const { stdout, stderr, given } = await scanned(
        ['--check-bypass', '--screenshot', shots, '--item', 'seo/one-h1', '--item', 'accessibility/contrast'],
        path,
      )
      for (const text of [stdout, stderr, given]) expect(text).not.toContain(SECRET.slice(0, 12))
      expect(await Bun.file(join(shots, 'desktop.jpg')).exists()).toBe(false)
      expect(told()).toEqual(['https shop.test'])
    },
    60_000,
  )

  test("a healthy page is read and pictured in its time, whatever its frames haven't loaded and its elements throw", async () => {
    const shots = join(dir, 'lazy')
    const started = performance.now()
    const { stderr, report } = await scanned(['--check-bypass', '--screenshot', shots, '--item', 'accessibility/contrast'], '/lazy')
    expect(stderr).toBe('')
    expect(report.findings.map(finding => `${finding.state}: ${finding.evidence}`)).toEqual([expect.stringMatching(/^met: /)])
    expect(await Bun.file(join(shots, 'desktop.jpg')).exists()).toBe(true)
    expect(performance.now() - started).toBeLessThan(45_000)
    await scanned(['--check-bypass', '--screenshot', join(dir, 'odd'), '--item', 'seo/one-h1'], '/odd')
    expect(await Bun.file(join(dir, 'odd', 'desktop.jpg')).exists()).toBe(true)
  }, 100_000)

  test.each(['/split', '/lines'])(
    'a secret split over markup (%s) is put together for no judge and no result',
    async path => {
      const { stdout, given } = await scanned(['--check-bypass', '--item', 'content/hero', '--item', 'content/facts', '--item', 'seo/one-h1'], path)
      expect(given).not.toContain('judged')
      for (const text of [stdout, given]) expect(text.replace(/[^\w.~-]/g, '')).not.toContain(SECRET)
    },
    60_000,
  )

  test("a body the site's script writes the secret into reaches no other host", async () => {
    await scanned(['--check-bypass', '--item', 'accessibility/contrast'], '/post')
    expect(asked.some(one => one.path === '/post/' && one.host === 'shop.test' && one.browser)).toBe(true)
    expect(told()).toEqual(['https shop.test'])
  }, 60_000)

  test('a body it streams to another host, which the browser keeps to itself, is not sent', async () => {
    streamed.length = 0
    await scanned(['--check-bypass', '--item', 'accessibility/contrast'], '/stream')
    expect(asked.some(one => one.path.startsWith('/stream') && one.host === 'shop.test' && one.browser)).toBe(true)
    // the browser asks whether it may, with nothing of the body
    expect(new Set(streamed)).toEqual(new Set(['OPTIONS ']))
  }, 60_000)

  test("an http:// address is let in with the secret on the way: what the firewall gives others isn't known", async () => {
    throughBoth = true
    try {
      const { report } = await scanned(['--check-bypass', '--item', 'ai-visibility/reachable', '--item', 'ai-visibility/ai-crawlers'], '/', 'http')
      expect(asked.some(one => one.scheme === 'http')).toBe(true)
      expect(told()).toEqual(['https shop.test'])
      expect(report.findings.map(finding => `${finding.item} ${finding.state}`).sort()).toEqual([
        'ai-visibility/ai-crawlers manual',
        'ai-visibility/reachable manual',
      ])
    } finally {
      throughBoth = false
    }
  }, 60_000)

  test('a frame let in with the secret says nothing of the page it is in, which needed none', async () => {
    throughBoth = open = true
    try {
      const { report } = await scanned(['--check-bypass', '--item', 'ai-visibility/reachable'], '/', 'http')
      expect(asked.some(one => one.path === '/fleet' && one.browser && one.secret)).toBe(true)
      expect(report.findings.map(finding => `${finding.item} ${finding.state}`)).toEqual(['ai-visibility/reachable met'])
    } finally {
      throughBoth = open = false
    }
  }, 60_000)

  test("a window the page opens by itself ends no scan, and isn't the page", async () => {
    const { report } = await scanned(['--check-bypass', '--item', 'ai-visibility/reachable', '--item', 'accessibility/contrast'], '/popup')
    expect(asked.some(one => one.path === '/opened' && one.browser)).toBe(true)
    expect(report.findings.map(finding => `${finding.item} ${finding.state}`).sort()).toEqual(['accessibility/contrast met', 'ai-visibility/reachable manual'])
  }, 60_000)

  test('without the flag the secret in the environment is not used: the firewall answers', async () => {
    const { report } = await scanned(['--item', 'security/headers'])
    expect(told()).toEqual([])
    expect(report.findings.map(finding => `${finding.item} ${finding.state}`).sort()).toEqual([
      'ai-visibility/reachable not_met',
      'security/headers couldnt_measure',
    ])
  }, 60_000)
})

test("a flag without its secret, or with one that can't be a secret, is refused before anything is asked", async () => {
  for (const [value, said] of [
    ['', "STANDARDS_SECRET_CHECK_BYPASS, which isn't set"],
    ['a b', 'must be 16 to 256 letters'],
  ] as const) {
    const proc = Bun.spawn(['bun', CLI, 'scan', 'http://127.0.0.1:9', '--check-bypass', '--item', 'seo/titles'], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, STANDARDS_PRIVATE_HOSTS: '*', STANDARDS_SECRET_CHECK_BYPASS: value },
    })
    expect(await proc.exited).toBe(1)
    const stderr = await new Response(proc.stderr).text()
    expect(stderr).toContain(said)
    if (value) expect(stderr).not.toContain(value)
  }
})
