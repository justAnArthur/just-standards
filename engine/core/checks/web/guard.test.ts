import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { type AddressInfo, connect, createServer } from 'node:net'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import { clearToVisit, get, refused, refusedByTheGuard, whyUnanswered } from '../expect.ts'
import { runCheck } from '../kinds/index.ts'
import { type Business, Check, type LoadedItem } from '../../workspace/index.ts'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { canLaunch, closeBrowser, visit } from './browser.ts'
import { excludeHosts, forgetLookups, guardProxy, isPrivateAddress, nothingListens, publicAddress, REFUSED_HEADER, refusedByGuard } from '../../guard/index.ts'

describe('isPrivateAddress', () => {
  test.each([
    ['0.0.0.0', true],
    ['10.1.2.3', true],
    ['100.64.0.1', true],
    ['100.127.255.255', true],
    ['127.0.0.1', true],
    ['127.255.0.9', true],
    ['169.254.169.254', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['192.168.1.1', true],
    ['192.0.0.8', true],
    ['198.18.0.1', true],
    ['224.0.0.251', true],
    ['255.255.255.255', true],
    ['::', true],
    ['::1', true],
    ['fc00::1', true],
    ['fd12:3456::1', true],
    ['fe80::1', true],
    ['ff02::1', true],
    ['::ffff:127.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['::ffff:169.254.169.254', true],
    ['64:ff9b::a00:1', true],
    ['2002:a00:1::', true],
    ['not an address', true],
    ['8.8.8.8', false],
    ['1.1.1.1', false],
    ['100.63.255.255', false],
    ['100.128.0.0', false],
    ['172.15.255.255', false],
    ['172.32.0.0', false],
    ['169.253.1.1', false],
    ['2606:4700:4700::1111', false],
    ['::ffff:8.8.8.8', false],
    ['2002:808:808::', false],
  ])('%s → %p', (address, refused) => {
    expect(isPrivateAddress(address)).toBe(refused)
  })
})

describe('the guard on get', () => {
  const hits: string[] = []
  const server = loopback({
    fetch(request) {
      const { pathname, port } = new URL(request.url)
      hits.push(pathname)
      if (pathname === '/to-private') return Response.redirect(`http://127.0.0.1:${port}/secret`, 302)
      if (pathname === '/to-metadata') return Response.redirect('http://169.254.169.254/latest/meta-data/', 302)
      if (pathname === '/to-listed') return Response.redirect('https://www.left-alone.example/', 302)
      if (pathname === '/gone') return new Response('gone', { status: 404 })
      if (pathname === '/shut') return new Response('no', { status: 403 })
      if (pathname === '/down') return new Response('down', { status: 503 })
      if (pathname === '/to-self') return Response.redirect(`http://localhost:${port}/ok`, 302)
      return new Response(`${pathname} served`)
    },
  })
  let restore = () => {}

  beforeEach(() => {
    hits.length = 0
    forgetLookups()
    // the guard on, with only `localhost` let through: 127.0.0.1 stands for a private address a site points at
    restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
  })
  afterEach(() => restore())
  afterAll(() => server.stop(true))

  test('refuses a private address on the first hop, before connecting', async () => {
    const restoreAll = setEnv({ STANDARDS_PRIVATE_HOSTS: '' })
    try {
      await expect(get(`http://localhost:${server.port}/`)).rejects.toThrow(/localhost can't be checked: it resolves to/)
      await expect(get(`http://127.0.0.1:${server.port}/`)).rejects.toThrow(/127\.0\.0\.1 can't be checked/)
      await expect(get(`http://[::1]:${server.port}/`)).rejects.toThrow(/::1 can't be checked/)
      await expect(get('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/169\.254\.169\.254 can't be checked/)
    } finally {
      restoreAll()
    }
    expect(hits).toEqual([])
  })

  test("the guard's refusal is the checker's, never the site's: no couldn't-measure reason", async () => {
    const restoreAll = setEnv({ STANDARDS_PRIVATE_HOSTS: '' })
    try {
      const thrown = await get(`http://127.0.0.1:${server.port}/`).then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(refusedByTheGuard(thrown)).toBe(true)
      expect(refusedByTheGuard(new Error('wrapped', { cause: thrown }))).toBe(true)
      expect(whyUnanswered(thrown)).toBeUndefined()
      const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business
      const check = Check.parse({ kind: 'http', requests: [{ path: '/', expect: [{ status: 200 }] }] })
      const outcome = await runCheck({
        business,
        asset: { id: 'site', kind: 'website', url: `http://127.0.0.1:${server.port}` },
        item: { check } as LoadedItem,
      })
      expect(outcome.state).toBe('error')
      expect(outcome).not.toHaveProperty('reason')
    } finally {
      restoreAll()
    }
    // the proxy's own 403 is never a refusal by the host
    expect(refused(403, new Headers({ [REFUSED_HEADER]: 'private-address' }))).toBe(false)
    expect(refused(403, new Headers())).toBe(true)
  })

  test('lets an allowed host through, through the proxy, its redirects followed hop by hop', async () => {
    const response = await get(`http://localhost:${server.port}/to-self`)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('/ok served')
    expect(hits).toEqual(['/to-self', '/ok'])
  })

  test('refuses a redirect to a private address, and never asks it', async () => {
    await expect(get(`http://localhost:${server.port}/to-private`)).rejects.toThrow(/127\.0\.0\.1 can't be checked/)
    await expect(get(`http://localhost:${server.port}/to-metadata`)).rejects.toThrow(/169\.254\.169\.254 can't be checked/)
    expect(hits).toEqual(['/to-private', '/to-metadata'])
  })

  test('a service that visits a page itself is given it only when the page led us to no host to leave alone; without such hosts nothing is asked', async () => {
    const clear = (path: string) => clearToVisit(`http://localhost:${server.port}${path}`)
    expect(await clear('/to-private')).toEqual({ clear: true })
    expect(hits).toEqual([])
    excludeHosts(['left-alone.example'])
    try {
      expect(await clear('/ok')).toEqual({ clear: true })
      expect(await clear('/gone')).toEqual({ clear: true })
      expect(await clear('/to-listed')).toEqual({ clear: false, reason: 'excluded' })
      expect(await clear('/down')).toEqual({ clear: false, reason: 'unavailable' })
      expect(await clear('/shut')).toEqual({ clear: false, reason: 'refused' })
      // nothing listens there to lead anywhere
      expect(await clearToVisit('http://localhost:1/')).toEqual({ clear: true })
      expect(whyUnanswered(await get(`http://localhost:${server.port}/to-listed`).catch((error: unknown) => error))).toBe('excluded')
    } finally {
      excludeHosts([])
    }
  })

  test('behind the proxy, a port nothing listens on is told from a connection cut off', async () => {
    const through = async (target: string) => {
      const { hostname, port } = new URL(await guardProxy())
      const ended = Promise.withResolvers<void>()
      const socket = connect(Number(port), hostname, () => socket.write(`GET ${target} HTTP/1.1\r\nhost: x\r\n\r\n`))
      socket.on('error', () => {}).on('close', () => ended.resolve())
      await ended.promise
    }
    const cut = createServer(socket => socket.destroy())
    await new Promise<void>(up => cut.listen(0, 'localhost', up))
    const since = Date.now()
    const cutOff = `http://localhost:${(cut.address() as AddressInfo).port}/`
    await through('http://localhost:1/')
    await through(cutOff)
    cut.close()
    expect([nothingListens('http://localhost:1/x', since), nothingListens(cutOff, since)]).toEqual([true, false])
    expect(nothingListens('http://localhost:1/x', Date.now() + 1)).toBe(false)
  })

  test('a request that handles its own redirects is refused at the private hop too', async () => {
    const first = await get(`http://localhost:${server.port}/to-private`, { redirect: 'manual' })
    expect(first.status).toBe(302)
    await expect(get(first.headers.get('location')!, { redirect: 'manual' })).rejects.toThrow(/can't be checked/)
    expect(hits).toEqual(['/to-private'])
  })

  test('http, https and data: are fetched; file: and the rest never', async () => {
    await expect(publicAddress('file:///etc/passwd')).rejects.toThrow(/only http and https/)
    await expect(get('file:///etc/passwd')).rejects.toThrow(/only http and https/)
    expect(await (await get('data:text/plain,hello')).text()).toBe('hello')
  })

  test('the proxy refuses a private address itself, for plain HTTP and for CONNECT', async () => {
    const proxy = new URL(await guardProxy())
    const ask = (head: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = connect(Number(proxy.port), proxy.hostname)
        let answer = ''
        socket.on('data', chunk => (answer += chunk.toString()))
        socket.on('end', () => resolve(answer))
        socket.on('error', reject)
        socket.write(head)
      })
    const plain = await ask(`GET http://127.0.0.1:${server.port}/secret HTTP/1.1\r\nhost: 127.0.0.1:${server.port}\r\n\r\n`)
    expect(plain).toStartWith('HTTP/1.1 403')
    expect(plain.toLowerCase()).toContain(`${REFUSED_HEADER}: private-address`)
    const tunnel = await ask(`CONNECT 169.254.169.254:443 HTTP/1.1\r\nhost: 169.254.169.254:443\r\n\r\n`)
    expect(tunnel).toStartWith('HTTP/1.1 403')
    expect(hits).toEqual([])
    // remembered, so a failed tunnel to that host is told from a site that didn't answer
    expect(refusedByGuard('https://169.254.169.254/')).toBe(true)
    expect(refusedByGuard('https://example.com/')).toBe(false)
  })
})

describe('the guard in the browser', async () => {
  const ok = await canLaunch()
  const hits: string[] = []
  const server = loopback({
    fetch(request) {
      const { pathname, port } = new URL(request.url)
      hits.push(pathname)
      if (pathname === '/') {
        const body = `<!doctype html><html><body><h1>Hi</h1>
<img src="http://127.0.0.1:${port}/secret.png">
<iframe src="http://localhost:${port}/frame-to-private"></iframe>
<script>fetch('http://127.0.0.1:${port}/secret-fetch').catch(() => {})</script></body></html>`
        return new Response(body, { headers: { 'content-type': 'text/html' } })
      }
      if (pathname === '/frame-to-private') return Response.redirect(`http://127.0.0.1:${port}/secret-frame`, 302)
      if (pathname === '/go-private') return Response.redirect(`http://127.0.0.1:${port}/secret-page`, 302)
      return new Response('secret')
    },
  })
  let restore = () => {}

  beforeEach(async () => {
    hits.length = 0
    forgetLookups()
    restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
    // launched again with the guard on
    await closeBrowser()
  })
  afterEach(async () => {
    restore()
    await closeBrowser()
  })
  afterAll(() => server.stop(true))

  test.skipIf(!ok)('a subresource, a frame redirect and a fetch to a private address are never sent', async () => {
    const result = await visit(`http://localhost:${server.port}/`, { viewport: 'desktop' })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(200)
    expect(hits).toContain('/')
    expect(hits).toContain('/frame-to-private')
    expect(hits.filter(path => path.startsWith('/secret'))).toEqual([])
  })

  test.skipIf(!ok)('a page that redirects to a private address is not loaded', async () => {
    const result = await visit(`http://localhost:${server.port}/go-private`, { viewport: 'desktop' })
    expect(hits).toEqual(['/go-private'])
    expect(result.status === 403 || !!result.error).toBe(true)
    // the guard's refusal, marked as such: a check gives it no reason and never reads it as the host refusing
    expect(result.guarded).toBe(true)
    const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business
    const check = Check.parse({ kind: 'browser', pages: ['/go-private'], expect: [{ console: {} }] })
    const outcome = await runCheck({ business, asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` }, item: { check } as LoadedItem })
    expect(outcome).toEqual({ state: 'error', evidence: "/go-private wasn't read: the checker's private-address guard refused its host" })
  })
})

test("importing the SDK's testing helpers leaves the guard on: only the test preload lets hosts through", async () => {
  const { STANDARDS_PRIVATE_HOSTS: _, ...env } = process.env
  const testing = ['web', 'browser', 'loopback', 'places', 'next', 'repo'].map(name => join(import.meta.dir, `../../../sdk/testing/${name}.ts`))
  const code = `${testing.map(file => `await import(${JSON.stringify(file)})`).join('\n')}\nconsole.log(process.env.STANDARDS_PRIVATE_HOSTS ?? 'unset')\nprocess.exit(0)`
  const proc = Bun.spawn(['bun', '-e', code], { env, stdout: 'pipe', stderr: 'pipe' })
  const [out, exit] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  expect(exit).toBe(0)
  expect(out.trim()).toBe('unset')
}, 60_000)
