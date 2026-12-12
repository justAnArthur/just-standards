import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
const run = async (files: Record<string, string>, next = '16.2.0') => {
  const dir = await gitRepo({ 'package.json': JSON.stringify({ dependencies: { next } }), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

test('awaited params, searchParams, cookies() and headers() pass', async () => {
  const outcome = await run({
    'app/[slug]/page.tsx': [
      "import { cookies } from 'next/headers'",
      'type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string }> }',
      'export async function generateMetadata({ params }: Props) {',
      '  const { slug } = await params',
      '  return { title: slug }',
      '}',
      'export default async function Page(props: Props) {',
      '  const params = await props.params',
      "  const theme = (await cookies()).get('theme')",
      '  return <h1 className={theme?.value}>{params.slug}</h1>',
      '}',
      '// cookies().get("old") in a comment is fine',
    ].join('\n'),
    'app/api/[id]/route.ts':
      'export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {\n  const { id } = await params\n  const q = new URL(request.url).searchParams.get("q")\n  return Response.json({ id, q })\n}\n',
    'app/client/page.tsx':
      "'use client'\nimport { use } from 'react'\nimport { useSearchParams } from 'next/navigation'\nexport default function Page(props: { params: Promise<{ id: string }> }) {\n  const { id } = use(props.params)\n  const searchParams = useSearchParams()\n  return <p>{id}{searchParams.get('q')}</p>\n}\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('awaited') })
})

test('fails on sync params typed as objects, destructured or read, and on sync cookies(), naming the lines', async () => {
  const outcome = await run({
    'app/[slug]/page.tsx': [
      'export default function Page({ params }: { params: { slug: string } }) {',
      '  const { slug } = params',
      '  return <h1>{params.slug}</h1>',
      '}',
    ].join('\n'),
    'lib/session.ts':
      "import { cookies as jar, headers } from 'next/headers'\nexport const token = () => jar().get('token')\nexport function ua() {\n  const list = headers()\n  return list.get('user-agent')\n}\n",
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['app/[slug]/page.tsx:1', 'app/[slug]/page.tsx:2', 'app/[slug]/page.tsx:3', 'lib/session.ts:2', 'lib/session.ts:4'])
    expect(outcome.evidence).toContain(hit)
})

test('an UnsafeUnwrapped cast left by the codemod fails', async () => {
  const outcome = await run({
    'app/legacy/page.tsx':
      "import { type UnsafeUnwrappedCookies, cookies } from 'next/headers'\nexport default async function Page() {\n  const c = (await cookies()) as unknown as UnsafeUnwrappedCookies\n  return null\n}\n",
  })
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('app/legacy/page.tsx:1') })
})

test('generateStaticParams keeps its plain params', async () => {
  const outcome = await run({
    'app/[locale]/[page]/page.tsx': [
      'export async function generateStaticParams({ params }: { params: { locale: string } }) {',
      '  return (await pages(params.locale)).map(page => ({ page }))',
      '}',
      'export default async function Page({ params }: { params: Promise<{ page: string }> }) {',
      '  const { page } = await params',
      '  return page',
      '}',
    ].join('\n'),
  })
  expect(outcome.state).toBe('pass')
})

test('headers() of another module and object literals named params are not request APIs', async () => {
  const outcome = await run({
    'app/page.tsx':
      "import { headers } from './lib'\nexport default function Page() {\n  const h = headers()\n  return <Link href={{ pathname: '/x', params: { slug: 'a' } }} />\n}\n",
  })
  expect(outcome.state).toBe('pass')
})

test("a value of its own named params or searchParams is no prop: an arrow on the Promise, a helper, a route handler's URLSearchParams (precision corpus)", async () => {
  const outcome = await run({
    // aurorascharff/next16-airline: the Promise's value, read in .then
    'app/search/page.tsx':
      "export default function Search({ searchParams }: PageProps<'/search'>) {\n  const query = searchParams.then(params => ({\n    from: params.from,\n  }))\n  return <Results query={query} />\n}\n",
    // aurorascharff/next16-commerce, UoaWDCC/wdcc-website-v4: a helper gets the awaited object
    'app/all/page.tsx':
      "export default async function All({ searchParams }: PageProps<'/all'>) {\n  return <List {...parse(await searchParams)} />\n}\nfunction parse(searchParams: Awaited<PageProps<'/all'>['searchParams']>) {\n  const { q } = searchParams\n  return { q, page: searchParams.page }\n}\n",
    'app/[year]/page.tsx':
      'export default async function Page({ params }: Props) {\n  const { year } = await params\n  return load({ year })\n}\nasync function load(params: { year: string }) {\n  const { year } = params\n  return year\n}\n',
    // fredrikburmester/streamystats: a route handler has no searchParams prop
    'app/api/r/route.ts':
      'export async function GET(request: NextRequest) {\n  return Response.json(parse(request.nextUrl.searchParams))\n}\nfunction parse(searchParams: URLSearchParams) {\n  return searchParams.get("limit")\n}\nconst read = (searchParams: URLSearchParams) => searchParams.get("type")\n',
  })
  expect(outcome).toMatchObject({ state: 'pass' })
})

test('junk: the props read synchronously in the default export, generateMetadata or a route handler still fail', async () => {
  const outcome = await run({
    'app/a/page.tsx': 'export default function Page({ params }) {\n  return params.slug\n}\n',
    'app/b/page.tsx': 'export async function generateMetadata({ searchParams }) {\n  const { q } = searchParams\n  return { title: q }\n}\n',
    'app/api/[id]/route.ts': 'export async function GET(request, { params }) {\n  return Response.json(params.id)\n}\n',
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['app/a/page.tsx:2', 'app/b/page.tsx:2', 'app/api/[id]/route.ts:2']) expect(outcome.evidence).toContain(hit)
})

test("image routes' params are sync before 16, and a 15 canary before 15.0.0 predates async request APIs (precision corpus: vercel/commerce, jherr)", async () => {
  const og = { 'app/[page]/opengraph-image.tsx': 'export default async function Image({ params }) {\n  return render(params.page)\n}\n' }
  expect((await run(og, '15.6.0-canary.60')).state).toBe('pass')
  const on16 = await run(og, '16.0.0')
  expect(on16.state).toBe('fail')
  expect(on16.evidence).toContain('app/[page]/opengraph-image.tsx:2')
  const page = { 'app/movie/[slug]/page.tsx': 'export default async function Movie({ params }) {\n  return params.slug\n}\n' }
  expect((await run(page, '15.0.0-canary.53')).state).toBe('pass')
  expect((await run(page, '15.0.0')).state).toBe('fail')
  // vercel/next.js#68812: async from 15.0.0-canary.171 and 15.0.0-rc.1; rc.0 was cut before it (review of PR 87)
  expect((await run(page, '15.0.0-canary.171')).state).toBe('fail')
  expect((await run(page, '15.0.0-rc.1')).state).toBe('fail')
  expect((await run(page, '15.0.0-rc.0')).state).toBe('pass')
})
