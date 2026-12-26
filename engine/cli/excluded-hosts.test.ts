// `--excluded-hosts`: a host on the list is asked nothing, in the scan and in the check of a workspace, by a request, by the browser or by a
// service that visits pages for us; what would have had to is `excluded`; and nothing printed or saved says what is on the list.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loopback } from 'just-standards/sdk/testing/loopback'
import type { ScanReport } from '../core/fix/index.ts'
import type { Result } from '../core/workspace/index.ts'

const CLI = join(import.meta.dir, 'standards.ts')
const LEFT_ALONE = 'Not read: it leads to a site the checker was told to leave alone.'
/** 127.0.0.1 is the site to leave alone; localhost, the same server, is the one that is checked. */
const LISTED = '127.0.0.1'

const html = (body: string) =>
  new Response(`<!doctype html><html lang="en"><head><title>Acme rents cars</title></head><body><h1>Cars</h1>${body}</body></html>`, {
    headers: { 'content-type': 'text/html' },
  })
/** Every request to the site to leave alone, and every one to a service. */
const asked: string[] = []
const services: string[] = []
const site = loopback({
  fetch(request) {
    const { hostname, pathname, port } = new URL(request.url)
    const there = `http://${LISTED}:${port}`
    if (hostname === LISTED) asked.push(pathname)
    if (pathname.startsWith('/service')) {
      services.push(pathname)
      return Response.json({ messages: [] })
    }
    if (pathname.startsWith('/moved')) return Response.redirect(`${there}/`, 301)
    if (pathname === '/partner') return Response.redirect(`${there}/partner`, 302)
    if (pathname === '/script-move/') return html(`<script>location.replace(${JSON.stringify(`${there}/`)})</script>`)
    if (pathname === '/needs/') return html(`<script src="${there}/app.js"></script>`)
    if (pathname === '/shows/') return html(`<img src="${there}/a.png" alt="A car">`)
    if (pathname === '/' || pathname === '/about') return html('<a href="/about">About</a> <a href="/partner">Our partner</a>')
    return new Response('nothing here', { status: 404 })
  },
})
const at = (path: string) => `http://localhost:${site.port}${path}`

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-excluded-'))
  await Bun.write(join(dir, 'hosts'), `opted-out.example\n\n${LISTED}\n`)
})
beforeEach(() => {
  asked.length = 0
  services.length = 0
})
afterAll(async () => {
  site.stop(true)
  await rm(dir, { recursive: true, force: true })
})

async function run(...args: string[]) {
  const env = {
    ...process.env,
    STANDARDS_PRIVATE_HOSTS: `localhost,${LISTED}`,
    STANDARDS_AI_DAILY_USD: '',
    STANDARDS_AI_LEDGER: '',
    STANDARDS_SITE_GAP_MS: '0',
    STANDARDS_NU_GAP_MS: '0',
    STANDARDS_NU_URL: at('/service/nu'),
    STANDARDS_PSI_URL: at('/service/psi'),
    STANDARDS_OBSERVATORY_URL: at('/service/observatory'),
  }
  const proc = Bun.spawn(['bun', CLI, ...args], { stdout: 'pipe', stderr: 'pipe', env })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}
const listed = () => ['--excluded-hosts', join(dir, 'hosts')]

test('a page that leads to a listed host: every check of a scan is `excluded`, nothing is asked there, no service is sent there, and nothing says where', async () => {
  const { stdout, stderr, code } = await run('scan', at('/moved'), '--json', '--stream', '--screenshot', join(dir, 'shots'), ...listed())
  expect(code).toBe(0)
  expect([asked, services]).toEqual([[], []])
  const lines = stdout.trim().split('\n')
  const { findings, crawl, summary } = JSON.parse(lines.at(-1)!) as ScanReport
  expect(findings.length).toBeGreaterThan(50)
  for (const { item, state, reason, evidence } of findings) expect([item, state, reason, evidence]).toEqual([item, 'couldnt_measure', 'excluded', LEFT_ALONE])
  expect(crawl).toBeUndefined()
  expect(summary).toMatchObject({ met: 0, of: 0 })
  expect(stderr).toBe(`no desktop screenshot: ${LEFT_ALONE}\nno mobile screenshot: ${LEFT_ALONE}\n`)
  for (const said of [LISTED, 'opted-out.example', join(dir, 'hosts')]) expect(stdout + stderr).not.toContain(said)
}, 120_000)

test('a page of the site that leads there is left out of the sample, unnamed, and the rest is measured as without a list', async () => {
  const items = ['seo/one-h1', 'seo/internal-links'].flatMap(item => ['--item', item])
  const { stdout, code } = await run('scan', at('/'), '--json', ...items, ...listed())
  expect(code).toBe(0)
  expect(asked).toEqual([])
  const { findings, crawl } = JSON.parse(stdout) as ScanReport
  expect(findings.map(({ item, state, reason }) => [item, state, reason]).sort()).toEqual([
    ['seo/internal-links', 'met', undefined],
    ['seo/one-h1', 'met', undefined],
  ])
  expect(findings.find(({ item }) => item === 'seo/one-h1')!.evidence).toEndWith('1 crawled page left out: the checker was told not to follow where it leads')
  expect(crawl!.pages.map(({ url }) => url)).toEqual([at('/'), at('/about')])
}, 60_000)

test('`standards check` keeps to it: the site, a redirect by script, and a script the page needs; a picture is only not loaded', async () => {
  const assets = ['moved', 'script-move/', 'needs/', 'shows/'].map((path, i) => `  - { id: a${i}, kind: website, url: "${at(`/${path}`)}" }\n`)
  const ws = join(dir, 'ws')
  await Bun.write(join(ws, 'businesses/acme.yml'), `id: acme\nname: Acme\nassets:\n${assets.join('')}packs: [content, seo, performance]\n`)
  const items = ['performance/lighthouse', 'seo/one-h1', 'content/no-console-errors'].flatMap(item => ['--item', item])
  const { stdout, stderr } = await run('check', 'acme', '--json', '--workspace', ws, ...items, ...listed())
  expect(asked).toEqual([])
  const results = stdout
    .trim()
    .split('\n')
    .map(line => JSON.parse(line) as Result)
  const of = (asset: string) => Object.fromEntries(results.filter(result => result.asset === asset).map(({ item, state, reason }) => [item, reason ?? state]))
  expect(of('a0')).toEqual({ 'performance/lighthouse': 'excluded', 'seo/one-h1': 'excluded', 'content/no-console-errors': 'excluded' })
  expect(of('a1')).toMatchObject({ 'seo/one-h1': 'pass', 'content/no-console-errors': 'excluded' })
  expect(of('a2')).toMatchObject({ 'seo/one-h1': 'pass', 'content/no-console-errors': 'excluded' })
  expect(of('a3')).toMatchObject({ 'seo/one-h1': 'pass', 'content/no-console-errors': 'pass' })
  const saved = await Bun.file(join(ws, '.state/results/acme.json')).text()
  for (const said of [LISTED, 'opted-out.example']) expect(stdout + stderr + saved).not.toContain(said)
}, 120_000)

test('without a list the same page is followed, as before', async () => {
  const { stdout } = await run('scan', at('/moved'), '--json', '--item', 'seo/one-h1')
  expect(asked.length).toBeGreaterThan(0)
  expect((JSON.parse(stdout) as ScanReport).findings[0]).toMatchObject({ item: 'seo/one-h1', state: 'met' })
}, 60_000)

test('a list that can’t be used stops the run before anything is asked, and is not repeated', async () => {
  await Bun.write(join(dir, 'bad'), 'fine.example\nhttps://secret.example/\n')
  const refused = [
    [['scan', at('/'), '--excluded-hosts', join(dir, 'bad')], '--excluded-hosts, by line: entry 2 of the hosts to leave alone is not a domain\n'],
    [['scan', at('/'), '--excluded-hosts', join(dir, 'none')], "--excluded-hosts can't be read (ENOENT)\n"],
    [['scan', `http://${LISTED}:${site.port}/`, ...listed()], `${LEFT_ALONE}\n`],
    [['status', ...listed()], '--excluded-hosts is for standards check and scan, not standards status\n'],
  ] as const
  for (const [args, stderr] of refused) expect(await run(...args)).toEqual({ stdout: '', stderr, code: 1 })
  expect([asked, services]).toEqual([[], []])
}, 60_000)
