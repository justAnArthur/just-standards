import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from './index.ts'
import { inScan, ScanRun } from '../scan-run.ts'
import { forgetPsi } from './psi.ts'
import { setEnv } from '../../env/index.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'

// A site: three pages in the sitemap, one with a duplicate title, one without a canonical; a DNS and a PSI endpoint.
const page = (title: string, canonical?: string, h1s = 1) =>
  `<html lang="sk"><head><title>${title}</title>${canonical ? `<link rel="canonical" href="${canonical}">` : ''}</head><body>${'<h1>x</h1>'.repeat(h1s)}</body></html>`
let psiAnswer: unknown = {}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { origin, pathname, searchParams } = new URL(request.url)
    const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    if (pathname === '/robots.txt') return new Response(`Sitemap: ${origin}/sitemap.xml`)
    if (pathname === '/sitemap.xml') return new Response(`<urlset>${['/', '/a', '/b', '/c'].map(p => `<url><loc>${origin}${p}</loc></url>`).join('')}</urlset>`)
    if (pathname === '/') return html(page('Home of Acme rentals', `${origin}/`))
    if (pathname === '/a') return html(page('Vans for every move', `${origin}/a`))
    if (pathname === '/b') return html(page('Vans for every move', `${origin}/`, 2))
    if (pathname === '/c') return new Response('gone', { status: 404 })
    if (pathname === '/dns') {
      const name = searchParams.get('name')
      const answers: Record<string, { type: number; data: string }[]> = {
        'acme.test': [
          { type: 16, data: '"google-site-verification=x"' },
          { type: 16, data: '"v=spf1 include:_spf.google.com" " ~all"' },
        ],
        '_dmarc.acme.test': [{ type: 16, data: '"v=DMARC1; p=none"' }],
      }
      return Response.json({ Status: 0, Answer: answers[name ?? ''] ?? [] })
    }
    if (pathname === '/psi') return Response.json(psiAnswer)
    return new Response('nope', { status: 404 })
  },
})

const asset = (extra: Partial<Asset> = {}): Asset => ({ id: 'site', kind: 'website', url: `http://localhost:${server.port}`, ...extra })
const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business
const run = (check: unknown, a = asset(), wsDir?: string) => runCheck({ business, asset: a, item: { check: Check.parse(check) } as LoadedItem, wsDir })

let repoDir = ''
beforeAll(async () => {
  process.env.STANDARDS_DOH_URL = `http://localhost:${server.port}/dns`
  process.env.STANDARDS_PSI_URL = `http://localhost:${server.port}/psi`
  repoDir = await mkdtemp(join(tmpdir(), 'standards-kinds-'))
  await Bun.write(join(repoDir, 'brand/logo.svg'), '<svg/>')
  await Bun.write(join(repoDir, 'app/page.tsx'), "export const dynamic = 'force-dynamic'\nexport default function Page() {}\n")
  await Bun.write(join(repoDir, 'app/layout.tsx'), 'export default function Layout() {}\n')
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ])
    Bun.spawnSync(['git', ...args], { cwd: repoDir })
})
afterAll(async () => {
  server.stop(true)
  await rm(repoDir, { recursive: true, force: true })
})

describe('crawl', () => {
  test('holds every sampled page to the expectations, finds duplicates, and names the pages', async () => {
    const outcome = await run({
      kind: 'crawl',
      pages: 10,
      expect: [
        { select: 'title', unique: true },
        { select: 'link[rel=canonical]', attr: 'href', self: true },
        { select: 'h1', max_count: 1 },
      ],
    })
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/c answered 404')
    expect(outcome.evidence).toContain('/b: link[rel=canonical] @href is http://localhost')
    expect(outcome.evidence).toContain('/b: 2 h1')
    expect(outcome.evidence).toContain('title "Vans for every move" on both /a and /b')
    expect(outcome.evidence).toContain('(3 pages (the home page')
  })

  test('an optional value may be missing; a present one is held to the assertion', async () => {
    const ok = await run({ kind: 'crawl', pages: 3, expect: [{ select: 'meta[name=robots]', attr: 'content', optional: true, not_matches: 'noindex' }] })
    // three pages: the home page and two of the sitemap's, spread over it (/a, /b)
    expect(ok).toEqual({ state: 'pass', evidence: '3 pages (the home page, 2 from the sitemap)' })
  })
})

describe('a page that leaves the site', () => {
  // the sitemap lists /account, which redirects to the sign-in page of another host: not the site's page
  const signIn = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response('<html><body>Sign in</body></html>', { headers: { 'content-type': 'text/html' } }),
  })
  const shop = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response(`Sitemap: ${origin}/sitemap.xml`)
      if (pathname === '/sitemap.xml')
        return new Response(`<urlset>${['/', '/a', '/account'].map(p => `<url><loc>${origin}${p}</loc></url>`).join('')}</urlset>`)
      if (pathname === '/account') return Response.redirect(`http://127.0.0.1:${signIn.port}/login`, 302)
      return new Response(page(`Page ${pathname}`), { headers: { 'content-type': 'text/html' } })
    },
  })
  afterAll(() => [signIn, shop].forEach(s => s.stop(true)))

  test('is left out of the sample, and the evidence says how many and why', async () => {
    const outcome = await run({ kind: 'crawl', pages: 5, expect: [{ select: 'title' }] }, asset({ url: `http://localhost:${shop.port}` }))
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('1 crawled page left out: it redirects to another host (/account → 127.0.0.1)')
  })
})

describe('dns', () => {
  test('one record of a name that holds is enough; TXT parts are joined', async () => {
    const outcome = await run(
      {
        kind: 'dns',
        records: [
          { type: 'TXT', expect: { matches: '^v=spf1 .*~all$' } },
          { name: '_dmarc', type: 'TXT', expect: { matches: 'p=(quarantine|reject)' } },
          { name: 'nothing', type: 'TXT' },
        ],
      },
      asset({ url: 'https://www.acme.test' }),
    )
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('TXT _dmarc.acme.test does not match /p=(quarantine|reject)/ ("v=DMARC1; p=none")')
    expect(outcome.evidence).toContain('no TXT nothing.acme.test record')
    expect(outcome.evidence).not.toContain('spf1')
  })
})

describe('psi', () => {
  test('field data decides; with none, the field assessment is manual, never judged on the lab run', async () => {
    const check = { kind: 'psi', field: { lcp_ms: 2500, inp_ms: 200, cls: 0.1 }, lab: { performance: 0.9 } }
    psiAnswer = {
      loadingExperience: {
        metrics: {
          LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3100 },
          INTERACTION_TO_NEXT_PAINT: { percentile: 120 },
          CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 4 },
        },
      },
      lighthouseResult: { categories: { performance: { score: 0.93 } } },
    }
    const field = await run(check)
    expect(field.state).toBe('fail')
    expect(field.evidence).toContain('LCP 3.1 s, over 2.5 s; INP 120 ms; CLS 0.04; (field, mobile); Lighthouse performance 93')

    forgetPsi()
    psiAnswer = {
      lighthouseResult: {
        categories: { performance: { score: 0.95 } },
        audits: { 'largest-contentful-paint': { numericValue: 1800 }, 'cumulative-layout-shift': { numericValue: 0.02 } },
      },
    }
    const lab = await run(check)
    expect(lab).toEqual({
      state: 'manual',
      evidence: `http://localhost:${server.port}/: no Chrome UX Report field data for the page or its origin (CrUX takes only publicly discoverable, sufficiently popular pages), so Core Web Vitals cannot be assessed from real visits; for reference, the lab run (not a field measure): LCP 1.8 s, CLS 0.02; Lighthouse performance 95`,
    })
  })
})

describe('psi in a scan', () => {
  test("each scan asks anew, its items share one answer, and one that failed isn't kept", async () => {
    const check = { kind: 'psi', lab: { performance: 0.9 } }
    const scored = (score: number) => ({ lighthouseResult: { categories: { performance: { score } } } })
    const scanned = () => {
      const within = new ScanRun({ url: `http://localhost:${server.port}/` })
      return () => inScan(within, () => run(check))
    }
    const first = scanned()
    const restore = setEnv({ STANDARDS_PSI_URL: 'http://127.0.0.1:9/' })
    expect((await first()).state).toBe('error')
    restore()
    psiAnswer = scored(0.95)
    expect((await first()).state).toBe('pass')
    psiAnswer = scored(0.5)
    expect((await first()).state).toBe('pass')
    expect((await scanned()()).state).toBe('fail')
  })
})

describe('repo', () => {
  test('glob counts tracked files; grep finds a pattern, or with none forbids it', async () => {
    const a = asset({ kind: 'repo', path: repoDir })
    expect(await run({ kind: 'repo', expect: [{ glob: 'brand/**/*.svg' }] }, a)).toMatchObject({ state: 'pass' })
    expect((await run({ kind: 'repo', expect: [{ glob: '{AGENTS,CLAUDE}.md' }] }, a)).evidence).toBe('no tracked file matches {AGENTS,CLAUDE}.md')
    // max: 0 forbids files, except the ones listed
    const envs = { kind: 'repo', expect: [{ glob: '**/.env{,.*,_*}', max: 0, except: ['**/.env.example'] }] }
    expect(await run(envs, a)).toMatchObject({ state: 'pass' })
    await Bun.write(join(repoDir, 'web/.env_site'), 'X=1')
    await Bun.write(join(repoDir, 'web/.env.example'), 'X=')
    Bun.spawnSync(['git', 'add', '.'], { cwd: repoDir })
    expect(await run(envs, a)).toEqual({ state: 'fail', evidence: `tracked in ${repoDir}: web/.env_site` })
    const segment = await run({ kind: 'repo', expect: [{ grep: '^export const (dynamic|revalidate)\\b', in: 'app/**/*.{ts,tsx}', none: true }] }, a)
    expect(segment).toEqual({ state: 'fail', evidence: '/^export const (dynamic|revalidate)\\b/ in app/page.tsx:1' })
    expect(await run({ kind: 'repo', expect: [{ grep: 'Layout', in: 'app/**' }] }, a)).toMatchObject({ state: 'pass' })
  })
})

describe('http', () => {
  test('sends the request headers, and counts elements', async () => {
    const outcome = await run({
      kind: 'http',
      requests: [{ path: '/b', headers: { 'user-agent': 'GPTBot/1.0' }, expect: [{ status: 200 }, { select: 'h1', max_count: 1 }] }],
    })
    expect(outcome).toEqual({ state: 'fail', evidence: `2 h1 on http://localhost:${server.port}/b, expected at most 1` })
  })
})

describe("a website's check_bypass secret", () => {
  // two sites, each recording the bypass header it was sent
  const seen: string[] = []
  const siteNamed = (who: string) =>
    Bun.serve({
      port: 0,
      fetch(request) {
        seen.push(`${who}=${request.headers.get('x-standards-check') ?? ''}`)
        return new Response('<html><head><title>x</title></head></html>', { headers: { 'content-type': 'text/html' } })
      },
    })
  const first = siteNamed('first')
  const second = siteNamed('second')
  let wsDir = ''
  beforeAll(async () => {
    wsDir = await mkdtemp(join(tmpdir(), 'standards-bypass-'))
    await Bun.write(join(wsDir, 'secrets.yml'), 'second-bypass: second-from-secrets-yml\n')
  })
  afterAll(async () => {
    first.stop(true)
    second.stop(true)
    await rm(wsDir, { recursive: true, force: true })
  })
  const check = { kind: 'http', requests: [{ path: '/', expect: [{ status: 200 }] }] }

  test("goes to its own site's origin, read from the environment the engine is given, else from secrets.yml", async () => {
    const restore = setEnv({ STANDARDS_SECRET_FIRST_BYPASS: 'first-from-env' })
    try {
      seen.length = 0
      const one = asset({ id: 'first', url: `http://localhost:${first.port}`, check_bypass: 'first-bypass' })
      const two = asset({ id: 'second', url: `http://localhost:${second.port}`, check_bypass: 'second-bypass' })
      expect((await run(check, one, wsDir)).state).toBe('pass')
      expect((await run(check, two, wsDir)).state).toBe('pass')
      expect(seen).toEqual(['first=first-from-env', 'second=second-from-secrets-yml'])
    } finally {
      restore()
    }
  })

  test('a secret that is named but not given is an error that says where to put it', async () => {
    const outcome = await run(check, asset({ id: 'third', check_bypass: 'third-bypass' }), wsDir)
    expect(outcome).toEqual({
      state: 'error',
      reason: 'prerequisite',
      evidence: `no secret third-bypass: set STANDARDS_SECRET_THIRD_BYPASS or put it in ${join(wsDir, 'secrets.yml')}`,
    })
  })
})
