import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = { '@payloadcms/plugin-redirects': '3.94.0' }) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const plugin = { 'src/plugins.ts': "export const plugins = [redirectsPlugin({ collections: ['pages', 'posts'] })]\n" }
const reader = {
  'src/utilities/getRedirects.ts':
    "export async function getRedirects() {\n  const { docs } = await payload.find({ collection: 'redirects', limit: 0 })\n  return docs\n}\n",
}
const component = {
  'src/components/PayloadRedirects/index.tsx':
    "import { redirect } from 'next/navigation'\nimport { getRedirects } from '@/utilities/getRedirects'\nexport async function PayloadRedirects({ url }) {\n  const hit = (await getRedirects()).find(r => r.from === url)\n  if (hit) redirect(hit.to.url)\n  return null\n}\n",
}

test("passes the template's chain: a reader, a component that redirects, a page that renders it", async () => {
  const outcome = await run({
    ...plugin,
    ...reader,
    ...component,
    'src/app/(frontend)/[slug]/page.tsx':
      'import { PayloadRedirects } from \'@/components/PayloadRedirects\'\nexport default function Page() {\n  return <PayloadRedirects url="/x" />\n}\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('served from src/app/(frontend)/[slug]/page.tsx') })
})

test('passes redirects read in next.config redirects()', async () => {
  const outcome = await run({
    ...plugin,
    'next.config.mjs':
      'export default {\n  async redirects() {\n    const docs = await fetch(`${process.env.CMS_URL}/api/redirects`).then(r => r.json())\n    return docs.map(d => ({ source: d.from, destination: d.to, permanent: true }))\n  },\n}\n',
  })
  expect(outcome.state).toBe('pass')
})

test('fails no plugin, a plugin with no collections, and a collection nothing reads', async () => {
  expect((await run({}, {})).evidence).toContain('not set up')
  expect((await run({ 'src/plugins.ts': 'redirectsPlugin({})' })).evidence).toContain('lists no collections')
  expect((await run(plugin)).evidence).toContain('no frontend code reads it')
})

test('junk: a getRedirects helper nothing calls fails', async () => {
  expect((await run({ ...plugin, ...reader })).evidence).toContain('no page, proxy or next.config redirects() answers a request with it')
})

test('junk: a redirect component no page renders fails', async () => {
  expect((await run({ ...plugin, ...reader, ...component })).state).toBe('fail')
})

test('a collections constant counts; a proxy gets the redirects from a route handler over HTTP and answers through a helper', async () => {
  const outcome = await run({
    'src/routing/redirects.ts':
      "export const REDIRECT_TARGETS: ('pages' | 'posts')[] = ['pages', 'posts']\nexport const redirects = redirectsPlugin({ collections: REDIRECT_TARGETS })\n",
    'src/routing/table.ts':
      "export async function loadTable(payload) {\n  const { docs } = await payload.find({ collection: 'redirects', limit: 0 })\n  return docs\n}\n",
    'src/app/(payload)/api/routing-table/route.ts':
      "import { loadTable } from '@/routing/table'\nexport async function GET() {\n  return Response.json(await loadTable(payload))\n}\n",
    'src/routing/tag.ts': "export const TABLE_PATH = '/api/routing-table'\n",
    'src/routing/resolver.ts':
      "import { TABLE_PATH } from './tag'\nexport async function getTable(origin: string) {\n  return (await fetch(new URL(TABLE_PATH, origin))).json()\n}\n",
    'src/routing/respond.ts': 'export function redirectResponse(request, to, status) {\n  return NextResponse.redirect(new URL(to, request.url), status)\n}\n',
    'src/proxy.ts':
      "import { getTable } from '@/routing/resolver'\nimport { redirectResponse } from '@/routing/respond'\nexport async function proxy(request) {\n  const hit = (await getTable(request.nextUrl.origin)).find(r => r.from === request.nextUrl.pathname)\n  if (hit) return redirectResponse(request, hit.to, 301)\n}\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('src/proxy.ts answers with it through src/routing/respond.ts') })
})

test('junk: a route handler nobody fetches, and a proxy that answers but never gets the redirects, fail', async () => {
  const outcome = await run({
    ...plugin,
    ...reader,
    'src/app/api/table/route.ts':
      "import { getRedirects } from '@/utilities/getRedirects'\nexport async function GET() {\n  return Response.json(await getRedirects())\n}\n",
    'src/routing/respond.ts': 'export function redirectResponse(request, to) {\n  return NextResponse.redirect(new URL(to, request.url))\n}\n',
    'src/proxy.ts': "import { redirectResponse } from '@/routing/respond'\nexport function proxy(request) {\n  return redirectResponse(request, '/')\n}\n",
  })
  expect(outcome.state).toBe('fail')
})
