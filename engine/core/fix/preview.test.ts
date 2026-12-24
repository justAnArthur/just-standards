import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readable } from '../checks/index.ts'
import { setEnv } from '../env/index.ts'
import { loadWorkspace, type RunRecord, secretOf } from '../workspace/index.ts'
import { run } from '../shell/index.ts'
import { checkPreview, hasPreviews, previewUrl } from './preview.ts'

const SECRET = 'not-a-real-bypass'
let dir = ''
let server: ReturnType<typeof Bun.serve>
// A preview of https://acme.example: its sitemap and canonicals name production, and it says noindex of its own.
const PROD = 'https://acme.example'
const aliased = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    const page = (path: string) =>
      new Response(`<html lang="en"><head><title>Acme ${path}</title><link rel="canonical" href="${PROD}${path}"></head><body><h1>Acme</h1></body></html>`, {
        headers: { 'content-type': 'text/html', 'x-robots-tag': 'noindex' },
      })
    if (pathname === '/robots.txt') return new Response(`Sitemap: ${PROD}/sitemap.xml`)
    if (pathname === '/sitemap.xml') return new Response(`<urlset><url><loc>${PROD}/</loc></url><url><loc>${PROD}/a</loc></url></urlset>`)
    if (pathname === '/' || pathname === '/a') return page(pathname)
    return new Response('nope', { status: 404 })
  },
})
let fixed = false
// another preview of production: the home page links /old, which the sitemap leaves out and whose canonical names a 404
const typoAsked: string[] = []
const typo = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    typoAsked.push(pathname)
    const page = (path: string, canonical: string, body = '') =>
      new Response(
        `<html lang="en"><head><title>Acme ${path}</title><link rel="canonical" href="${PROD}${canonical}"></head><body><h1>Acme</h1>${body}</body></html>`,
        {
          headers: { 'content-type': 'text/html' },
        },
      )
    if (pathname === '/robots.txt') return new Response(`Sitemap: ${PROD}/sitemap.xml`)
    if (pathname === '/sitemap.xml') return new Response(`<urlset><url><loc>${PROD}/</loc></url></urlset>`)
    if (pathname === '/') return page('/', '/', `<a href="${PROD}/old">Old</a>`)
    if (pathname === '/old') return page('/old', fixed ? '/old' : '/gone')
    return new Response('nope', { status: 404 })
  },
})
let restoreEnv: () => void

// A Vercel preview: without the bypass header it sends you to sign in.
beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch: request =>
      request.headers.get('x-vercel-protection-bypass') === SECRET
        ? new Response('<html></html>', {
            headers: {
              'strict-transport-security': 'max-age=63072000; includeSubDomains',
              'x-content-type-options': 'nosniff',
              'x-frame-options': 'DENY',
              'referrer-policy': 'strict-origin-when-cross-origin',
              'permissions-policy': 'camera=(), microphone=(), geolocation=()',
            },
          })
        : new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?url=x' } }),
  })
  dir = await mkdtemp(join(tmpdir(), 'standards-preview-'))
  const fake = join(dir, 'gh')
  await Bun.write(
    fake,
    `#!/bin/sh
case "$2" in
  "repos/acme/site/deployments?sha=abc1234") echo '[{"id":2},{"id":1}]' ;;
  "repos/acme/site/deployments/2/statuses") echo '[{"state":"failure"}]' ;;
  "repos/acme/site/deployments/1/statuses") echo '[{"state":"success","environment_url":"${server.url.origin}"},{"state":"in_progress"}]' ;;
  "repos/acme/alias/deployments?sha=abc1234") echo '[{"id":9}]' ;;
  "repos/acme/alias/deployments/9/statuses") echo '[{"state":"success","environment_url":"${aliased.url.origin}"}]' ;;
  "repos/acme/typo/deployments?sha=abc1234") echo '[{"id":7}]' ;;
  "repos/acme/typo/deployments?sha=def5678") echo '[{"id":7}]' ;;
  "repos/acme/typo/deployments/7/statuses") echo '[{"state":"success","environment_url":"${typo.url.origin}"}]' ;;
  "repos/acme/site/deployments?per_page=30") echo '[{"id":1,"environment":"Preview","production_environment":false}]' ;;
  "repos/acme/pages/deployments?per_page=30") echo '[{"id":5,"environment":"github-pages","production_environment":false}]' ;;
  *) echo '[]' ;;
esac
`,
  )
  await chmod(fake, 0o755)
  restoreEnv = setEnv({ STANDARDS_GH_BIN: fake })
  const site = { id: 'site', kind: 'website', url: 'https://acme.example', repo: 'acme/site' }
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    JSON.stringify({ id: 'acme', name: 'Acme', assets: [{ ...site, vercel_bypass: 'acme-bypass' }], packs: ['website'] }),
  )
  await Bun.write(join(dir, 'businesses/open.yml'), JSON.stringify({ id: 'open', name: 'Open', assets: [site], packs: ['website'] }))
  // A repo served on GitHub Pages: it deploys production only, never a PR's preview.
  await run(['git', 'init', '-q', join(dir, 'pages')])
  await Bun.write(
    join(dir, 'businesses/pages.yml'),
    JSON.stringify({
      id: 'pages',
      name: 'Pages',
      assets: [{ id: 'site', kind: 'repo', url: 'https://acme.github.io/pages/', repo: 'acme/pages', path: join(dir, 'pages') }],
      packs: ['code-quality'],
    }),
  )
  await Bun.write(join(dir, 'secrets.yml'), `acme-bypass: ${SECRET}\n`)
  await Bun.write(
    join(dir, 'businesses/alias.yml'),
    JSON.stringify({ id: 'alias', name: 'Alias', assets: [{ id: 'site', kind: 'website', url: PROD, repo: 'acme/alias' }], packs: ['seo', 'website'] }),
  )
  await Bun.write(
    join(dir, 'businesses/typo.yml'),
    JSON.stringify({ id: 'typo', name: 'Typo', assets: [{ id: 'site', kind: 'website', url: PROD, repo: 'acme/typo' }], packs: ['seo'] }),
  )
})

afterAll(async () => {
  server.stop(true)
  aliased.stop(true)
  typo.stop(true)
  restoreEnv()
  await rm(dir, { recursive: true, force: true })
})

const record = (business: string) => ({ business, asset: 'site', items: ['security/headers'] }) as RunRecord

test('the preview is the newest successful deployment of the commit', async () => {
  expect(await previewUrl('acme/site', 'abc1234')).toBe(server.url.origin)
  expect(await previewUrl('acme/site', 'fff0000')).toBeUndefined()
})

test("checks the run's items on the preview, through its protection bypass", async () => {
  const ws = await loadWorkspace(dir)
  const preview = await checkPreview(ws, record('acme'), 'abc1234')
  expect(preview).toMatchObject({ sha: 'abc1234', url: server.url.origin })
  expect(preview.note).toBeUndefined()
  expect(preview.results).toHaveLength(1)
  expect(preview.results[0]).toMatchObject({ item: 'security/headers', state: 'pass' })
})

test('says why nothing was checked: a protected preview without a bypass, or no deployment yet', async () => {
  const ws = await loadWorkspace(dir)
  const locked = await checkPreview(ws, record('open'), 'abc1234')
  expect(locked.results).toEqual([])
  expect(locked.note).toContain('is protected: set vercel_bypass on site')
  expect((await checkPreview(ws, record('acme'), 'fff0000')).note).toBe('no preview deployment of fff0000 yet')
})

test("a preview stands in for production: its production URLs are read from it, and its own noindex doesn't count", async () => {
  const ws = await loadWorkspace(dir)
  const items = ['seo/canonical-self', 'seo/indexable', 'security/tls']
  const preview = await checkPreview(ws, { business: 'alias', asset: 'site', items, worktree: '/nowhere' } as RunRecord, 'abc1234')
  expect(preview).toMatchObject({ url: aliased.url.origin, skipped: ['security/tls'] })
  expect(preview.results.map(r => [r.item, r.state])).toEqual([
    ['seo/canonical-self', 'pass'],
    ['seo/indexable', 'pass'],
  ])
  expect(preview.results[0]?.evidence).toContain('2 pages')
})

test('on a preview, a page found by a link is on the site: its canonical to a 404 fails', async () => {
  const ws = await loadWorkspace(dir)
  const preview = await checkPreview(ws, { business: 'typo', asset: 'site', items: ['seo/canonical-self'], worktree: '/nowhere' } as RunRecord, 'abc1234')
  expect(preview.results[0]).toMatchObject({ item: 'seo/canonical-self', state: 'fail' })
  expect(preview.results[0]?.evidence).toContain('/old: the canonical is')
})

// some hosts keep one preview address per pull request: the address says nothing about which commit is served there
test('a re-check at the same preview address reads the preview as it is now', async () => {
  const ws = await loadWorkspace(dir)
  const typos = { business: 'typo', asset: 'site', items: ['seo/canonical-self'], worktree: '/nowhere' } as RunRecord
  expect((await checkPreview(ws, typos, 'abc1234')).results[0]?.state).toBe('fail')
  fixed = true
  try {
    expect((await checkPreview(ws, typos, 'def5678')).results[0]?.state).toBe('pass')
  } finally {
    fixed = false
  }
})

test('the items of one look at a preview share what they read of it', async () => {
  const ws = await loadWorkspace(dir)
  const reads = async (items: string[]) => {
    typoAsked.length = 0
    const preview = await checkPreview(ws, { business: 'typo', asset: 'site', items, worktree: '/nowhere' } as RunRecord, 'abc1234')
    expect(preview.results).toHaveLength(items.length)
    return typoAsked.filter(path => path === '/old').length
  }
  const one = await reads(['seo/canonical-self'])
  expect(one).toBeGreaterThan(0)
  expect(await reads(['seo/canonical-self', 'seo/indexable'])).toBe(one)
})

test('a repo that only deploys production has no preview to wait for', async () => {
  expect(await hasPreviews('acme/site')).toBe(true)
  expect(await hasPreviews('acme/pages')).toBe(false)
})

test('an item that reads the code is checked in the worktree, though the repo is also served and has no preview', async () => {
  const ws = await loadWorkspace(dir)
  const preview = await checkPreview(
    ws,
    { business: 'pages', asset: 'site', items: ['security-source/tracked-secrets'], worktree: join(dir, 'pages') } as RunRecord,
    'abc1234',
  )
  expect(preview.note).toBeUndefined()
  expect(preview.results.map(r => [r.item, r.state])).toEqual([['security-source/tracked-secrets', 'pass']])
})

test('a missing secret names the file', async () => {
  expect(secretOf(dir, 'nope')).rejects.toThrow(`no secret nope: set STANDARDS_SECRET_NOPE or put it in ${join(dir, 'secrets.yml')}`)
})

test('an AI check reads the page without scripts, styles, SVG, comments or class names', async () => {
  const html = `<html><head><style>h1{color:red}</style><script>alert(1)</script></head>
    <body class="a b"><!-- note --><h1 class="text-4xl" data-x="1">Invoices,   approved.</h1><svg><path d="M0"/></svg>
    <a href="/contact" style="color:red">Start free</a></body></html>`
  expect(await readable(html)).toBe('<html><head></head>\n<body><h1>Invoices, approved.</h1>\n<a href="/contact">Start free</a></body></html>')
})
