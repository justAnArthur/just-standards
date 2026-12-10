import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = {}) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), 'src/payload.config.ts': 'export default buildConfig({})\n', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const query = (life: string, tag = "cacheTag('pages')") =>
  `import config from '@payload-config'\nimport { getPayload } from 'payload'\nexport async function pages() {\n  'use cache'\n  ${tag}\n  ${life}\n  const payload = await getPayload({ config })\n  return payload.find({ collection: 'pages' })\n}\n`
const weeks = "cacheLife('weeks')"
const hook =
  "import { revalidateTag } from 'next/cache'\nexport const refresh = () => revalidateTag('pages', 'max')\nexport const Pages = { slug: 'pages', fields: [], hooks: { afterChange: [refresh] } }\n"
const toolkit = { '@justanarthur/payload-www': '2.9.0' }
const toolkitConfig = (options = '') =>
  `import { createWWWConfig } from '@justanarthur/payload-www/config'\nconst { withWWWConfig } = createWWWConfig(${options})\nexport default buildConfig(withWWWConfig({}))\n`

test('cached CMS reads with a tag a hook clears pass, constants included', async () => {
  expect(await run({ 'src/lib/pages.ts': query(weeks), 'src/collections/Pages.ts': hook })).toEqual({
    state: 'pass',
    evidence: 'CMS content is cached until a change clears it: revalidateTag/updateTag in src/collections/Pages.ts',
  })
  const constant = await run({
    'src/lib/tags.ts': "export const PAGES_TAG = 'pages'\n",
    'src/lib/pages.ts': query(weeks, 'cacheTag(PAGES_TAG)'),
    'src/collections/Pages.ts': "import { revalidateTag } from 'next/cache'\nexport const refresh = () => revalidateTag(PAGES_TAG, 'max')\n",
  })
  expect(constant.state).toBe('pass')
})

test('the toolkit passes when its revalidate plugin runs', async () => {
  const outcome = await run(
    { 'src/payload.config.ts': toolkitConfig(), 'src/app/page.tsx': "import { queryDocBySlug } from '@justanarthur/payload-www'\nexport default () => null\n" },
    toolkit,
  )
  expect(outcome).toEqual({ state: 'pass', evidence: "CMS content is cached until a change clears it: @justanarthur/payload-www's revalidate plugin" })
})

test('fails a timer shorter than a day: a route segment rendering CMS content, a cacheLife profile, seconds, or no cacheLife at all', async () => {
  const segment = await run({
    'src/lib/pages.ts': query(weeks),
    'src/collections/Pages.ts': hook,
    'src/app/[slug]/page.tsx': "import { pages } from '@/lib/pages'\nexport const revalidate = 1800\nexport default async function Page() { return pages() }\n",
  })
  expect(segment.evidence).toContain('src/app/[slug]/page.tsx:2 revalidate = 1800')
  // untagged: nothing a publish clears sits beside the timer
  const evidence = async (life: string) => (await run({ 'src/lib/pages.ts': query(life, ''), 'src/collections/Pages.ts': hook })).evidence
  expect(await evidence("cacheLife('hours')")).toContain(
    "refreshes on a timer shorter than a day, not when an editor publishes: src/lib/pages.ts:6 cacheLife('hours')",
  )
  expect(await evidence('cacheLife({ revalidate: 1_800 })')).toContain('src/lib/pages.ts:6 revalidate: 1800')
  expect(await evidence('')).toContain("'use cache' with no cacheLife (15 minutes)")
})

test('a day or more, written as a product, passes', async () => {
  const outcome = await run({
    'src/lib/pages.ts': query('cacheLife({ revalidate: 60 * 60 * 24 * 7 })'),
    'src/collections/Pages.ts': hook,
    'src/app/page.tsx': "import { pages } from '@/lib/pages'\nexport const revalidate = 60 * 60 * 24\nexport default () => pages()\n",
  })
  expect(outcome.state).toBe('pass')
})

test("a timer on data that isn't the CMS is that data's business", async () => {
  expect(
    await run({
      'src/app/tracking/page.tsx': "export const revalidate = 300\nexport default async function Page() { return fetch('https://carrier.example/api') }\n",
    }),
  ).toEqual({
    state: 'pass',
    evidence: 'no code reads the CMS',
  })
  const collection = await run({
    'src/lib/pages.ts': query(weeks),
    'src/collections/Pages.ts': hook,
    'src/collections/Rates.ts':
      "import type { CollectionConfig } from 'payload'\nexport const rates = () => fetch('https://fx.example', { next: { revalidate: 300 } })\n",
  })
  expect(collection.state).toBe('pass')
})

test('junk: a cached CMS read with no tag, or a tag no revalidateTag clears, fails', async () => {
  expect((await run({ 'src/lib/pages.ts': query(weeks, ''), 'src/collections/Pages.ts': hook })).evidence).toContain(
    "cached CMS reads with no cache tag, so publishing can't clear them: src/lib/pages.ts",
  )
  expect((await run({ 'src/lib/pages.ts': query(weeks, "cacheTag('llms-txt')"), 'src/collections/Pages.ts': hook })).evidence).toContain(
    "cache tags no revalidateTag or updateTag clears: 'llms-txt' (src/lib/pages.ts)",
  )
  expect((await run({ 'src/lib/pages.ts': query(weeks) })).evidence).toContain("'pages' (src/lib/pages.ts)")
})

test("junk: the tag named elsewhere (a collection slug), revalidatePath, a comment, or an unknown constant doesn't clear it", async () => {
  const evidence = async (files: Record<string, string>) => (await run({ 'src/lib/pages.ts': query(weeks), ...files })).evidence
  const slugAndPath =
    "import { revalidatePath } from 'next/cache'\nexport const Pages = { slug: 'pages', hooks: { afterChange: [() => revalidatePath('/x')] } }\n"
  expect(await evidence({ 'src/collections/Pages.ts': slugAndPath })).toContain("'pages' (src/lib/pages.ts)")
  expect(await evidence({ 'src/collections/Pages.ts': "// revalidateTag('pages')\nexport const Pages = {}\n" })).toContain("'pages' (src/lib/pages.ts)")
  const unknown = await run({ 'src/lib/pages.ts': query(weeks, 'cacheTag(NEVER)'), 'src/collections/Pages.ts': hook })
  expect(unknown.evidence).toContain("NEVER (src/lib/pages.ts: a tag this check can't resolve to a string)")
})

test('junk: the toolkit as a dependency without its plugin, or with it switched off, fails', async () => {
  const read = { 'src/app/page.tsx': "import { queryDocBySlug } from '@justanarthur/payload-www'\nexport default () => null\n" }
  const message = "the config doesn't run its revalidate plugin"
  expect((await run(read, toolkit)).evidence).toContain(message)
  expect((await run({ ...read, 'src/payload.config.ts': toolkitConfig('{ revalidate: false }') }, toolkit)).evidence).toContain(message)
})

test('a helper that wraps revalidateTag clears what its callers pass; tags spread per document clear per document', async () => {
  const helper = await run({
    'src/lib/paths.ts': "export const PATHS_TAG = 'site-paths'\n" + query(weeks, 'cacheTag(PATHS_TAG)'),
    'src/payload.config.ts':
      "import { revalidateTag } from 'next/cache'\nconst refresh = (tag: string) => ({ context }) => {\n  if (context.disableRevalidate) return\n  revalidateTag(tag, 'max')\n}\nexport default buildConfig({ collections: [{ slug: 'pages', hooks: { afterChange: [refresh(PATHS_TAG)] } }] })\n",
  })
  expect(helper.state).toBe('pass')
  const spread = await run({
    'src/lib/links.ts': query(weeks, 'cacheTag(\n    ...ids.map((id) => `pages:${id}`),\n  )'),
    'src/collections/Pages.ts': "import { revalidateTag } from 'next/cache'\nexport const refresh = ({ doc }) => revalidateTag(`pages:${doc.id}`, 'max')\n",
  })
  expect(spread.state).toBe('pass')
})

test('junk: a helper that wraps revalidateTag but is never called with the tag leaves it uncleared', async () => {
  const outcome = await run({
    'src/lib/paths.ts': query(weeks, "cacheTag('site-paths')"),
    'src/payload.config.ts':
      "import { revalidateTag } from 'next/cache'\nconst refresh = (tag: string) => () => revalidateTag(tag, 'max')\nexport default buildConfig({ hooks: [refresh('other')] })\n",
  })
  expect(outcome.evidence).toContain("'site-paths' (src/lib/paths.ts)")
})

test('junk: the wrong helper, or an expression this check cannot name, clears nothing', async () => {
  const wrong = await run({
    'src/lib/paths.ts': query(weeks, "cacheTag('pages')"),
    'src/payload.config.ts':
      "import { revalidateTag } from 'next/cache'\nconst label = (tag: string) => tag.trim()\nconst refresh = (tag: string) => () => revalidateTag(tag, 'max')\nexport default buildConfig({ a: label('pages'), hooks: [refresh('other')] })\n",
  })
  expect(wrong.evidence).toContain("'pages' (src/lib/paths.ts)")
  const expression = await run({
    'src/lib/pages.ts': query(weeks, 'cacheTag(`pages:${id}`)'),
    'src/collections/Pages.ts': "import { revalidateTag } from 'next/cache'\nexport const refresh = ({ doc }) => revalidateTag(doc.collection, 'max')\n",
  })
  expect(expression.evidence).toContain('cache tags no revalidateTag or updateTag clears')
})

test('a route timer counts only where the route reaches the CMS; sitemaps and typed timers count', async () => {
  const base = { 'src/lib/pages.ts': query(weeks), 'src/collections/Pages.ts': hook }
  const rates = await run({
    ...base,
    'src/app/rates/page.tsx': "import { rates } from '@/lib/rates'\nexport const revalidate = 3600\nexport default () => rates()\n",
    'src/lib/rates.ts': "export const rates = () => fetch('https://fx.example')\n",
  })
  expect(rates.state).toBe('pass')
  const sitemap = await run({
    ...base,
    'src/app/sitemap.ts': "import { pages } from '../lib/pages'\nexport const revalidate: number = 60\nexport default () => pages()\n",
  })
  expect(sitemap.evidence).toContain('src/app/sitemap.ts:2 revalidate = 60')
})

test("tags with escapes or nested templates parse; a later fetch's revalidate isn't cacheLife's", async () => {
  const escaped = await run({
    'src/lib/pages.ts': query(weeks, "cacheTag('it\\'s', 'pages')"),
    'src/collections/Pages.ts': hook + "export const b = () => revalidateTag('it\\'s')\n",
  })
  expect(escaped.state).toBe('pass')
  const nested = await run({
    'src/lib/pages.ts': query(weeks, 'cacheTag(`page-${slug ?? `home`}`)'),
    'src/collections/Pages.ts': "import { revalidateTag } from 'next/cache'\nexport const r = ({ doc }) => revalidateTag(`page-${doc.slug}`)\n",
  })
  expect(nested.state).toBe('pass')
  const later = await run({
    'src/lib/pages.ts':
      query('cacheLife({ stale: 300, expire: 60 * 60 * 24 * 30 })') + "export const fx = () => fetch('https://fx.example', { next: { revalidate: 60 } })\n",
    'src/collections/Pages.ts': hook,
  })
  expect(later.state).toBe('pass')
})

// camasys-web's helpers: a rest parameter looped over, spread into another helper, called with imported constants
const bustTagsFile =
  "const NO_STORE = 'Invariant: static generation store missing'\nexport async function revalidateTags(...tags: string[]): Promise<void> {\n  const { revalidateTag } = await import('next/cache')\n  try {\n    for (const tag of tags) revalidateTag(tag, { expire: 0 })\n  } catch (error) {\n    if (!(error instanceof Error && error.message.startsWith(NO_STORE))) throw error\n  }\n}\nexport const bustTags =\n  (...tags: string[]) =>\n  async <T>({ doc }: { doc: T }): Promise<T> => {\n    await revalidateTags(...tags)\n    return doc\n  }\n"
const helpers = {
  'src/shared/lib/bustTags.ts': bustTagsFile,
  'src/modules/fleet/slugs.ts': "export const CARS_TAG = 'cars'\nexport const SITE_TAG = 'site'\nexport const ROUTING_TAG = 'routing'\n",
  'src/modules/fleet/cars.ts':
    "import { bustTags } from '@/shared/lib/bustTags'\nimport { CARS_TAG } from './slugs'\nexport const Cars = { slug: 'cars', hooks: { afterChange: [bustTags(CARS_TAG)], afterDelete: [bustTags(CARS_TAG)] } }\n",
  'src/modules/site/site.ts':
    "import { bustTags } from '@/shared/lib/bustTags'\nimport { SITE_TAG } from '../fleet/slugs'\nconst bust = bustTags(SITE_TAG)\nexport const Site = { slug: 'site', hooks: { afterChange: [bust] } }\n",
  'src/modules/routing/hooks.ts':
    "import { revalidateTags } from '@/shared/lib/bustTags'\nimport { ROUTING_TAG } from '../fleet/slugs'\nexport async function bustRouting() {\n  await revalidateTags(ROUTING_TAG)\n}\nexport const routingAfterChange = async ({ doc }) => {\n  await bustRouting()\n  return doc\n}\n",
  'src/modules/routing/rewrites.ts':
    "import { routingAfterChange as afterRewrite } from './hooks'\nexport const Rewrites = { slug: 'rewrites', hooks: { afterChange: [afterRewrite] } }\n",
}

test('helper chains clear what their callers pass: a rest parameter looped over, spread on, through imported constants', async () => {
  const outcome = await run({ ...helpers, 'src/lib/pages.ts': query(weeks, 'cacheTag(CARS_TAG, SITE_TAG, ROUTING_TAG)') })
  expect(outcome).toEqual({ state: 'pass', evidence: 'CMS content is cached until a change clears it: revalidateTag/updateTag in src/shared/lib/bustTags.ts' })
  const expression = await run({
    'src/lib/pages.ts': query(weeks, "cacheTag('pages')"),
    'src/lib/bust.ts':
      "import { revalidateTag } from 'next/cache'\nexport const bustAll = async (...tags: string[]) => {\n  for (const tag of tags) revalidateTag(tag)\n}\nexport const forward = (...tags: string[]) => () => bustAll(...tags)\nexport const Pages = { slug: 'pages', hooks: { afterChange: [forward('pages')] } }\n",
  })
  expect(expression.state).toBe('pass')
})

test('junk: a tag no helper chain is called with, or a loop over something other than a rest parameter, stays uncleared', async () => {
  const missing = await run({ ...helpers, 'src/lib/pages.ts': query(weeks, "cacheTag(CARS_TAG, 'fees')") })
  expect(missing.evidence).toBe("cache tags no revalidateTag or updateTag clears: 'fees' (src/lib/pages.ts)")
  const loop = await run({
    'src/lib/pages.ts': query(weeks, "cacheTag('pages')"),
    'src/collections/Pages.ts':
      "import { revalidateTag } from 'next/cache'\nexport const refresh = (tags: string[]) => {\n  for (const tag of tags) revalidateTag(tag)\n}\nexport const hook = () => refresh(['pages'])\n",
  })
  expect(loop.evidence).toContain("'pages' (src/lib/pages.ts)")
})

const revalidate = { '@pro-laico/payload-revalidate': '0.8.5' }
const revalidateConfig = "import { revalidatePlugin } from '@pro-laico/payload-revalidate'\nexport default buildConfig({ plugins: [revalidatePlugin()] })\n"
const tagDocFile = (body: string) =>
  `${body}\nexport async function tagDoc<T>(doc: T, collection: string): Promise<T> {\n  return helpers.cacheDoc(doc, collection)\n}\n`
const block =
  "import { getPayload } from 'payload'\nimport { tagDoc } from '@/shared/lib/tagDoc'\nasync function crossCar(id: number) {\n  'use cache'\n  cacheLife('weeks')\n  const payload = await getPayload({ config })\n  const found = await payload.findByID({ collection: 'cars', id })\n  return tagDoc(found, 'cars')\n}\n"

test("a tagging helper imported from a file that uses createCacheHelpers tags per document, cleared by the toolkit's plugin", async () => {
  const outcome = await run(
    {
      'src/payload.config.ts': revalidateConfig,
      'src/shared/lib/tagDoc.ts': tagDocFile(
        "import { createCacheHelpers } from '@pro-laico/payload-revalidate/cache'\nconst helpers = createCacheHelpers(getPayload({ config }))",
      ),
      'src/blocks/cross.block.tsx': block,
    },
    revalidate,
  )
  expect(outcome).toEqual({ state: 'pass', evidence: "CMS content is cached until a change clears it: @pro-laico/payload-revalidate's revalidate plugin" })
})

test("junk: an imported helper whose file doesn't tag, or one that is never called, leaves the read untagged", async () => {
  const plain = await run(
    {
      'src/payload.config.ts': revalidateConfig,
      'src/shared/lib/tagDoc.ts': tagDocFile('const helpers = { cacheDoc: <T>(doc: T, _collection: string) => doc }'),
      'src/blocks/cross.block.tsx': block,
    },
    revalidate,
  )
  expect(plain.evidence).toBe("cached CMS reads with no cache tag, so publishing can't clear them: src/blocks/cross.block.tsx")
  const uncalled = await run(
    {
      'src/payload.config.ts': revalidateConfig,
      'src/shared/lib/tagDoc.ts': tagDocFile(
        "import { createCacheHelpers } from '@pro-laico/payload-revalidate/cache'\nconst helpers = createCacheHelpers(getPayload({ config }))",
      ),
      'src/blocks/cross.block.tsx': block.replace("return tagDoc(found, 'cars')", 'return found'),
    },
    revalidate,
  )
  expect(uncalled.evidence).toContain('cached CMS reads with no cache tag')
})

test('a short timer beside cache tags a publish clears passes, named in the evidence', async () => {
  const outcome = await run({ 'src/lib/pages.ts': query("cacheLife('hours')"), 'src/collections/Pages.ts': hook })
  expect(outcome).toEqual({
    state: 'pass',
    evidence:
      "CMS content is cached until a change clears it: revalidateTag/updateTag in src/collections/Pages.ts, plus a timer at src/lib/pages.ts:6 cacheLife('hours'), beside its tags",
  })
})

test('junk: a short timer with no tags, with a tag nobody clears, or in another function than the tags, fails', async () => {
  const timer = "refreshes on a timer shorter than a day, not when an editor publishes: src/lib/pages.ts:6 cacheLife('hours')"
  expect((await run({ 'src/lib/pages.ts': query("cacheLife('hours')", ''), 'src/collections/Pages.ts': hook })).evidence).toContain(timer)
  const uncleared = await run({ 'src/lib/pages.ts': query("cacheLife('hours')", "cacheTag('pages', 'llms-txt')"), 'src/collections/Pages.ts': hook })
  expect(uncleared.evidence).toContain(timer)
  expect(uncleared.evidence).toContain("'llms-txt' (src/lib/pages.ts)")
  const apart = await run({
    'src/lib/pages.ts': `${query(weeks)}export async function posts() {\n  'use cache'\n  cacheLife('hours')\n  return fetch('https://cms.example')\n}\n`,
    'src/collections/Pages.ts': hook,
  })
  expect(apart.evidence).toContain("src/lib/pages.ts:12 cacheLife('hours')")
})

test('junk: another export of the tagging file (formatPrice) tags nothing; a short timer beside it fails', async () => {
  const outcome = await run(
    {
      'src/payload.config.ts': revalidateConfig,
      'src/shared/lib/tagDoc.ts': `${tagDocFile(
        "import { createCacheHelpers } from '@pro-laico/payload-revalidate/cache'\nconst helpers = createCacheHelpers(getPayload({ config }))",
      )}export const formatPrice = (n: number) => \`\${n} EUR\`\n`,
      'src/blocks/price.block.tsx':
        "import { getPayload } from 'payload'\nimport { formatPrice } from '@/shared/lib/tagDoc'\nasync function price(id: number) {\n  'use cache'\n  cacheLife('minutes')\n  const payload = await getPayload({ config })\n  const found = await payload.findByID({ collection: 'cars', id })\n  return formatPrice(found.price)\n}\n",
    },
    revalidate,
  )
  expect(outcome.evidence).toContain("src/blocks/price.block.tsx:5 cacheLife('minutes')")
  expect(outcome.evidence).toContain("cached CMS reads with no cache tag, so publishing can't clear them: src/blocks/price.block.tsx")
})

const refreshHelper = "import { revalidateTag } from 'next/cache'\nexport const refresh = (tag: string) => () => revalidateTag(tag, 'max')\n"
test('junk: a method of the same name, an unrelated function of the same name, or a factory never set as a hook clears nothing', async () => {
  const evidence = async (files: Record<string, string>) =>
    (await run({ 'src/lib/pages.ts': query(weeks), 'src/lib/refresh.ts': refreshHelper, ...files })).evidence
  expect(
    await evidence({ 'src/collections/Pages.ts': "export const Pages = { slug: 'pages', hooks: { afterChange: [client.refresh('pages')] } }\n" }),
  ).toContain("'pages' (src/lib/pages.ts)")
  expect(
    await evidence({
      'src/collections/Pages.ts':
        "const refresh = (tag: string) => () => console.log(tag)\nexport const Pages = { slug: 'pages', hooks: { afterChange: [refresh('pages')] } }\n",
    }),
  ).toContain("'pages' (src/lib/pages.ts)")
  expect(
    await evidence({
      'src/collections/Pages.ts': "import { refresh } from '@/lib/refresh'\nconst bust = refresh('pages')\nexport const Pages = { slug: 'pages', hooks: {} }\n",
    }),
  ).toContain("'pages' (src/lib/pages.ts)")
  // the same factory, set as a hook through its const, clears it
  const used = await run({
    'src/lib/pages.ts': query(weeks),
    'src/lib/refresh.ts': refreshHelper,
    'src/collections/Pages.ts':
      "import { refresh } from '@/lib/refresh'\nconst bust = refresh('pages')\nexport const Pages = { slug: 'pages', hooks: { afterChange: [bust] } }\n",
  })
  expect(used.state).toBe('pass')
})

test('junk: a for-of loop that closed before the call does not make the call loop over the rest parameter', async () => {
  const outcome = await run({
    'src/lib/pages.ts': query(weeks),
    'src/collections/Pages.ts':
      "import { revalidateTag } from 'next/cache'\nconst refresh = (tag: string, ...tags: string[]) => () => {\n  for (const tag of tags) console.log(tag)\n  revalidateTag(tag)\n}\nexport const Pages = { slug: 'pages', hooks: { afterChange: [refresh('other', 'pages')] } }\n",
  })
  expect(outcome.evidence).toContain("'pages' (src/lib/pages.ts)")
})

test('a helper reached by its default export, or through a barrel that re-exports it (renamed or *), clears what it is passed', async () => {
  const pass = async (files: Record<string, string>) => (await run({ 'src/lib/pages.ts': query(weeks), ...files })).state
  const hooked = (from: string, name = 'refresh') => `${from}\nexport const Pages = { slug: 'pages', hooks: { afterChange: [${name}('pages')] } }\n`
  const named = "import { revalidateTag } from 'next/cache'\nexport function refresh(tag: string) {\n  return () => revalidateTag(tag, 'max')\n}\n"
  expect(
    await pass({
      'src/lib/bust.ts':
        "import { revalidateTag } from 'next/cache'\nexport default function refresh(tag: string) {\n  return () => revalidateTag(tag, 'max')\n}\n",
      'src/collections/Pages.ts': hooked("import refresh from '@/lib/bust'"),
    }),
  ).toBe('pass')
  expect(
    await pass({
      'src/lib/bust.ts': named,
      'src/lib/index.ts': "export { refresh } from './bust'\n",
      'src/collections/Pages.ts': hooked("import { refresh } from '@/lib'"),
    }),
  ).toBe('pass')
  expect(
    await pass({
      'src/lib/bust.ts': named,
      'src/lib/index.ts': "export * from './bust'\n",
      'src/shared/index.ts': "export { refresh as bustPages } from '../lib'\n",
      'src/collections/Pages.ts': hooked("import { bustPages } from '@/shared'", 'bustPages'),
    }),
  ).toBe('pass')
})

test('a hook held in a variable (shorthand or named) or added by a plugin onto hooks.<slot> clears what it is passed', async () => {
  const pass = async (collection: string) =>
    (await run({ 'src/lib/pages.ts': query(weeks), 'src/lib/refresh.ts': refreshHelper, 'src/collections/Pages.ts': collection })).state
  const from = "import { refresh } from '@/lib/refresh'\n"
  expect(await pass(`${from}const afterChange = [refresh('pages')]\nexport const Pages = { slug: 'pages', hooks: { afterChange } }\n`)).toBe('pass')
  expect(await pass(`${from}const list = [refresh('pages')]\nexport const Pages = { slug: 'pages', hooks: { afterChange: list } }\n`)).toBe('pass')
  expect(
    await pass(
      `${from}export const plugin = (config) => {\n  for (const c of config.collections) c.hooks.afterChange.push(refresh('pages'))\n  return config\n}\n`,
    ),
  ).toBe('pass')
  expect(
    await pass(
      `${from}const bust = refresh('pages')\nexport const plugin = (c) => {\n  c.hooks.afterChange = [...(c.hooks?.afterChange ?? []), bust]\n  return c\n}\n`,
    ),
  ).toBe('pass')
  // held in a variable nothing sets as a hook: still uncleared
  expect(await pass(`${from}const afterChange = [refresh('pages')]\nexport const Pages = { slug: 'pages', hooks: {} }\n`)).toBe('fail')
})

test('junk: a name on a hooks.<slot> line that is not pushed or assigned as a hook, or another key of an object holding the call, clears nothing', async () => {
  const state = async (collection: string) =>
    (await run({ 'src/lib/pages.ts': query(weeks), 'src/lib/refresh.ts': refreshHelper, 'src/collections/Pages.ts': collection })).state
  const from = "import { refresh } from '@/lib/refresh'\n"
  expect(
    await state(
      `${from}const bust = refresh('pages')\nexport const plugin = (c) => {\n  c.hooks.afterChange = c.hooks.afterChange.filter(h => h !== bust)\n  return c\n}\n`,
    ),
  ).toBe('fail')
  expect(
    await state(
      `${from}const log = () => undefined\nconst helpers = { bust: refresh('pages'), log }\nexport const Pages = { slug: 'pages', hooks: { afterChange: [helpers.log] } }\n`,
    ),
  ).toBe('fail')
  // the key that holds the call, set as a hook, clears it
  expect(
    await state(
      `${from}const log = () => undefined\nconst helpers = { bust: refresh('pages'), log }\nexport const Pages = { slug: 'pages', hooks: { afterChange: [helpers.bust] } }\n`,
    ),
  ).toBe('pass')
})

test('an inline function a plugin pushes or assigns onto hooks.<slot> is hook code as a whole', async () => {
  const state = async (collection: string) =>
    (await run({ 'src/lib/pages.ts': query(weeks), 'src/lib/refresh.ts': refreshHelper, 'src/collections/Pages.ts': collection })).state
  const from = "import { refresh } from '@/lib/refresh'\n"
  expect(
    await state(`${from}export const plugin = (hooks) => {\n  hooks.afterChange.push(async ({ doc }) => {\n    refresh('pages')\n    return doc\n  })\n}\n`),
  ).toBe('pass')
  expect(
    await state(
      `${from}export const plugin = (hooks) => {\n  hooks.afterChange = [...(hooks.afterChange ?? []), async ({ doc }) => {\n    refresh('pages')\n  }]\n}\n`,
    ),
  ).toBe('pass')
})
