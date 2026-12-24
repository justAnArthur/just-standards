import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Context, withChecker } from 'just-standards/sdk'
import { spaced } from 'just-standards/sdk/exec'
import { setEnv } from 'just-standards/sdk/testing/repo'
import htmlValid, { localChecker } from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

// A fake Nu checker: an error for every `<center>` (with its line), a warning for every `<section>` without a heading.
const posted: { type: string | null; agent: string | null; at: number }[] = []
const nu = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    if (request.method !== 'POST' || url.searchParams.get('out') !== 'json') return new Response('bad request', { status: 400 })
    posted.push({ type: request.headers.get('content-type'), agent: request.headers.get('user-agent'), at: Date.now() })
    const body = await request.text()
    if (body.includes('HUGE')) return new Response('Bad Gateway', { status: 502 })
    if (body.includes('BUSY')) return new Response('Too Many Requests', { status: 429 })
    const lines = body.split('\n')
    const messages = lines.flatMap((line, i) => [
      ...(line.includes('<center>') ? [{ type: 'error', lastLine: i + 1, message: 'The “center” element is obsolete.' }] : []),
      ...[...line.matchAll(/<b id="(\w+)">/g)].map(match => ({
        type: 'error',
        lastLine: i + 1,
        message: `Duplicate ID “${match[1]}”.`,
        extract: `x${match[0]}y`,
        hiliteStart: 1,
        hiliteLength: match[0].length,
      })),
      ...(line.includes('<section>') ? [{ type: 'info', subType: 'warning', lastLine: i + 1, message: 'Section lacks heading.' }] : []),
    ])
    return Response.json({ messages })
  },
})

const page = (body: string) => `<!doctype html>\n<html lang="en">\n<head><title>t</title></head>\n<body>\n${body}\n</body>\n</html>`
const site = (pages: Record<string, string>, status: Record<string, number> = {}, listed = Object.keys(pages)) =>
  Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname, origin } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response('')
      if (pathname === '/sitemap.xml') return new Response(`<urlset>${listed.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`)
      const html = pages[pathname]
      if (status[pathname]) return new Response('slow down', { status: status[pathname], headers: { 'content-type': 'text/html' } })
      return html ? new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) : new Response('nope', { status: 404 })
    },
  })
const servers = [nu]
afterAll(() => {
  for (const server of servers) server.stop(true)
  delete process.env.STANDARDS_NU_URL
  delete process.env.STANDARDS_NU_GAP_MS
})
process.env.STANDARDS_NU_URL = `${nu.url.origin}/nu/`
process.env.STANDARDS_NU_GAP_MS = '0'
process.env.STANDARDS_NU_RETRY_MS = '0'
const check = (url: string) => htmlValid({ asset: { id: 'site', kind: 'website', url } } as Context)

test('errors on the home page and the sampled pages fail, named by path and line; warnings do not count', async () => {
  const server = site({ '/': page('<center>hi</center>'), '/a': page('<section><p>ok</p></section>'), '/b': page('<p>ok</p>\n<center>x</center>') })
  servers.push(server)
  posted.length = 0
  const outcome = await check(server.url.origin)
  expect(outcome).toEqual({
    state: 'fail',
    evidence: `2 HTML errors by ${nu.url.host} (/ 1, /a 0, /b 1): /:5: The “center” element is obsolete.; /b:6: The “center” element is obsolete.`,
  })
  expect(posted).toHaveLength(3)
  expect(posted[0]!.type).toBe('text/html; charset=utf-8')
  expect(posted[0]!.agent).toBe(withChecker('html-valid (one page a second at most)'))
})

test('valid pages pass; a sampled page that does not answer is named, not validated', async () => {
  const server = site({ '/': page('<p>ok</p>'), '/a': page('<p>ok</p>'), '/gone': page('') }, { '/gone': 500 })
  servers.push(server)
  expect(await check(server.url.origin)).toEqual({ state: 'pass', evidence: `no HTML errors by ${nu.url.host} on /, /a; not read: /gone (500)` })
})

test('a home page behind a rate limit, or a checker that is down, is an error', async () => {
  const limited = site({ '/': page('<p>ok</p>') }, { '/': 429 })
  const fine = site({ '/': page('<p>ok</p>') })
  servers.push(limited, fine)
  expect(await check(limited.url.origin)).toEqual({ state: 'error', reason: 'refused', evidence: 'the host answered 429 (rate limited) instead of the page' })
  process.env.STANDARDS_NU_URL = 'http://127.0.0.1:1/nu/'
  const down = await check(fine.url.origin)
  process.env.STANDARDS_NU_URL = `${nu.url.origin}/nu/`
  expect(down.state).toBe('error')
  expect(down.evidence).toEndWith('nothing was validated')
})

test('the same error is shown once with its count and the markup it points at; a page the checker fails on is named', async () => {
  const server = site({ '/': page('<b id="x"><b id="x"><b id="x">'), '/huge': page('HUGE') })
  servers.push(server)
  posted.length = 0
  expect(await check(server.url.origin)).toEqual({
    state: 'fail',
    evidence: `3 HTML errors by ${nu.url.host} (/ 3): /:5: Duplicate ID “x”. at <b id="x"> ×3; not validated: /huge (the Nu checker answered 502, 0 KB of HTML)`,
  })
  expect(posted).toHaveLength(3) // the page that got a 502 was asked once more
  const huge = site({ '/': page('HUGE') })
  servers.push(huge)
  expect(await check(huge.url.origin)).toEqual({
    state: 'error',
    evidence: 'not validated: / (the Nu checker answered 502, 0 KB of HTML); nothing was validated',
  })
})

test("the public checker's 429 is an error that says it was rate-limited, never a fail", async () => {
  const busy = site({ '/': page('<p>BUSY</p>'), '/a': page('<p>BUSY</p>') })
  servers.push(busy)
  expect(await check(busy.url.origin)).toEqual({
    state: 'error',
    evidence: `rate-limited by ${nu.url.host}, which allows one page a second at most; install vnu (or set STANDARDS_VNU_JAR) to check locally; not validated: / (rate-limited: the public Nu checker answered 429, 0 KB of HTML), /a (rate-limited: the public Nu checker answered 429, 0 KB of HTML); nothing was validated`,
  })
  const some = site({ '/': page('<p>ok</p>'), '/a': page('<p>BUSY</p>') })
  servers.push(some)
  const outcome = await check(some.url.origin)
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith(`rate-limited by ${nu.url.host}`)
  expect(outcome.evidence).toContain('no errors on /, but not validated: /a (rate-limited')
})

test('requests to the public checker are a gap apart', async () => {
  const started = Date.now()
  const times: number[] = []
  await Promise.all([1, 2, 3].map(() => spaced('test-gap', 40).then(() => times.push(Date.now() - started))))
  expect(times[2]! - times[0]!).toBeGreaterThanOrEqual(75)
})

test('a local checker is preferred: vnu on the PATH, else STANDARDS_VNU_JAR with java', () => {
  if (Bun.which('vnu')) return
  delete process.env.STANDARDS_VNU_JAR
  expect(localChecker()).toBeUndefined()
  process.env.STANDARDS_VNU_JAR = '/opt/vnu.jar'
  expect(localChecker()).toEqual(Bun.which('java') ? ['java', '-jar', '/opt/vnu.jar'] : undefined)
  delete process.env.STANDARDS_VNU_JAR
})

test("junk: a vnu found only through a relative PATH entry is not run: in a checkout it would be the repo's file", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-vnu-'))
  await Bun.write(join(dir, 'bin/vnu'), '#!/bin/sh\n')
  await chmod(join(dir, 'bin/vnu'), 0o755)
  // a process of its own: PATH is relative from its start, as one with `./node_modules/.bin` on it is
  const code = `const { localChecker } = await import(${JSON.stringify(join(import.meta.dir, 'check.ts'))})
console.log(localChecker()?.[0] ?? 'none')`
  const asked = Bun.spawnSync([process.execPath, '-e', code], { cwd: dir, env: { PATH: 'bin' } })
  await rm(dir, { recursive: true, force: true })
  expect([asked.stdout.toString(), asked.stderr.toString()]).toEqual(['none\n', ''])
})

test('junk: a sitemap of one URL and clean first pages; an error on a page the links reach still fails', async () => {
  const links = ['/a', '/b', '/c', '/d', '/e'].map(path => `<a href="${path}">${path}</a>`).join('')
  const server = site(
    {
      '/': page(`<p>${links}</p>`),
      '/a': page('<p>a</p>'),
      '/b': page('<p>b</p>'),
      '/c': page('<p>c</p>'),
      '/d': page('<p>d</p>'),
      '/e': page('<center>e</center>'),
    },
    {},
    ['/'],
  )
  servers.push(server)
  const outcome = await check(server.url.origin)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/e:5: The “center” element is obsolete.')
})
