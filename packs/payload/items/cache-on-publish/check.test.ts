import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = {}) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const query = (life: string, tag = "cacheTag('pages')") =>
  `import config from '@payload-config'\nimport { getPayload } from 'payload'\nexport async function pages() {\n  'use cache'\n  ${tag}\n  cacheLife(${life})\n  const payload = await getPayload({ config })\n  return payload.find({ collection: 'pages' })\n}\n`
const hook =
  "import { revalidateTag } from 'next/cache'\nexport const refresh = () => revalidateTag('pages', 'max')\nexport const Pages = { hooks: { afterChange: [refresh] } }\n"

test('cached CMS reads with a tag a hook clears pass', async () => {
  expect(await run({ 'src/lib/pages.ts': query("'weeks'"), 'src/collections/Pages.ts': hook })).toEqual({
    state: 'pass',
    evidence: 'CMS content is cached until a change clears it: 1 file clearing tags (src/collections/Pages.ts)',
  })
})

test('the toolkit that tags its reads and clears them on change passes', async () => {
  const outcome = await run(
    { 'src/app/page.tsx': "import { queryDocBySlug } from '@justanarthur/payload-www'\nexport default () => null\n" },
    { '@justanarthur/payload-www': '2.9.0' },
  )
  expect(outcome).toEqual({ state: 'pass', evidence: 'CMS content is cached until a change clears it: @justanarthur/payload-www' })
})

test('fails a timer shorter than a day on CMS reads: segment revalidate, cacheLife profile or seconds', async () => {
  const segment = await run({
    'src/app/[slug]/page.tsx': "import { getPayload } from 'payload'\nexport const revalidate = 1800\nexport default async function Page() { return null }\n",
    'src/collections/Pages.ts': hook,
  })
  expect(segment.evidence).toContain('src/app/[slug]/page.tsx:2 revalidate = 1800')
  expect((await run({ 'src/lib/pages.ts': query("'hours'"), 'src/collections/Pages.ts': hook })).evidence).toContain("cacheLife('hours')")
  expect((await run({ 'src/lib/pages.ts': query('{ revalidate: 1_800 }'), 'src/collections/Pages.ts': hook })).evidence).toContain('revalidate: 1800')
})

test("a timer on data that isn't the CMS is that data's business", async () => {
  const outcome = await run({
    'src/app/tracking/page.tsx': "export const revalidate = 300\nexport default async function Page() { return fetch('https://carrier.example/api') }\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'CMS content is read per request, with no cache to go stale' })
})

test('junk: a cached CMS read with no tag, a tag no hook clears, or caching with nothing that clears fails', async () => {
  expect((await run({ 'src/lib/pages.ts': query("'weeks'", ''), 'src/collections/Pages.ts': hook })).evidence).toContain(
    "cached CMS reads with no cache tag, so publishing can't clear them: src/lib/pages.ts",
  )
  expect((await run({ 'src/lib/pages.ts': query("'weeks'", "cacheTag('llms-txt')"), 'src/collections/Pages.ts': hook })).evidence).toContain(
    "cache tags no hook clears: 'llms-txt' (src/lib/pages.ts)",
  )
  expect((await run({ 'src/lib/pages.ts': query("'max'") })).evidence).toContain('cache tags no hook clears')
})

test('junk: a revalidateTag only in a comment clears nothing', async () => {
  const outcome = await run({ 'src/lib/pages.ts': query("'weeks'"), 'src/collections/Pages.ts': "// revalidateTag('pages')\nexport const Pages = {}\n" })
  expect(outcome.state).toBe('fail')
})
