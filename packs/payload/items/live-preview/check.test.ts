import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = { '@payloadcms/live-preview-react': '3.94.0' }) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const config = {
  'src/payload.config.ts': "export default buildConfig({ admin: { livePreview: { url: ({ data }) => `/${data.slug}`, collections: ['pages'] } } })\n",
  'src/collections/Pages.ts': "export const Pages = { slug: 'pages', fields: [], versions: { drafts: { autosave: { interval: 375 } } } }\n",
}
const refresh = {
  'src/components/LivePreviewListener.tsx':
    "'use client'\nimport { RefreshRouteOnSave } from '@payloadcms/live-preview-react'\nexport const LivePreviewListener = () => <RefreshRouteOnSave serverURL={process.env.NEXT_PUBLIC_SERVER_URL} refresh={() => {}} />\n",
}

test('passes livePreview with a url and a frontend that refreshes', async () => {
  expect(await run({ ...config, ...refresh })).toEqual({ state: 'pass', evidence: expect.stringContaining('updates as the editor types') })
})

test('fails without livePreview', async () => {
  expect((await run({ 'src/payload.config.ts': 'admin: {}' })).state).toBe('fail')
})

test('junk: an empty livePreview, or one in a comment, fails', async () => {
  expect((await run({ 'src/payload.config.ts': 'admin: { livePreview: {} }', ...refresh })).evidence).toContain('no livePreview with a url')
  expect((await run({ 'src/payload.config.ts': '// admin: { livePreview: { url } }\nadmin: {}', ...refresh })).state).toBe('fail')
})

test('junk: livePreview set in the admin but nothing on the frontend refreshes', async () => {
  expect((await run(config)).evidence).toContain('no page renders RefreshRouteOnSave')
  expect((await run({ ...config, ...refresh }, {})).evidence).toContain('no @payloadcms/live-preview-react')
})

test('drafts that autosave may come from a toolkit: the autosave column in a schema migration counts', async () => {
  const { 'src/collections/Pages.ts': _, ...withoutCollection } = config
  const outcome = await run({ ...withoutCollection, ...refresh, 'src/migrations/20261208_initial.ts': 'CREATE TABLE "_pages_v" (\n  "autosave" boolean\n);\n' })
  expect(outcome.state).toBe('pass')
})

test('useLivePreview renders what is typed and needs no autosave', async () => {
  const { 'src/collections/Pages.ts': _, ...withoutCollection } = config
  const client = {
    'src/components/Page.tsx':
      "'use client'\nimport { useLivePreview } from '@payloadcms/live-preview-react'\nexport const Page = () => useLivePreview({ initialData: {} })\n",
  }
  expect((await run({ ...withoutCollection, ...client })).state).toBe('pass')
})

test('a collection that sets its own livePreview is the one previewed; a dbName renames its versions table', async () => {
  const own = await run({
    'src/collections/Pages.ts':
      "export const Pages = { slug: 'pages', fields: [], admin: { livePreview: { url: '/preview' } }, versions: { drafts: { autosave: true } } }\n",
    ...refresh,
  })
  expect(own.state).toBe('pass')
  const renamed = await run({
    'src/payload.config.ts': config['src/payload.config.ts'],
    'src/payload.config.extra.ts': "pages.dbName = 'pg'\n",
    'src/migrations/20261208_initial.ts': 'CREATE TABLE "_pg_v" (\n  "id" serial,\n  "autosave" boolean\n);\n',
    ...refresh,
  })
  expect(renamed.state).toBe('pass')
})

test('junk: RefreshRouteOnSave with previewed drafts that never autosave fails, though another collection autosaves', async () => {
  const outcome = await run({
    'src/payload.config.ts': config['src/payload.config.ts'],
    'src/collections/Pages.ts': "export const Pages = { slug: 'pages', fields: [], versions: { drafts: true } }\n// versions: { drafts: { autosave: true } }\n",
    'src/collections/Notes.ts': "export const Notes = { slug: 'notes', fields: [], versions: { drafts: { autosave: true } } }\n",
    'src/migrations/20261208_initial.ts': 'CREATE TABLE "_notes_v" (\n  "autosave" boolean\n);\nCREATE TABLE "_pages_v" (\n  "id" serial\n);\n',
    ...refresh,
  })
  expect(outcome.evidence).toContain("pages doesn't autosave drafts")
})

test('junk: useLivePreview imported but never called is no client-side preview', async () => {
  const { 'src/collections/Pages.ts': _, ...withoutCollection } = config
  const unused = {
    'src/components/Page.tsx':
      "import { useLivePreview } from '@payloadcms/live-preview-react'\nimport { RefreshRouteOnSave } from '@payloadcms/live-preview-react'\nexport const Page = () => <RefreshRouteOnSave />\n",
  }
  expect((await run({ ...withoutCollection, ...unused })).evidence).toContain("pages doesn't autosave drafts")
})

test('a collection-level livePreview finds its collection through a constant slug or a shared admin object', async () => {
  const constant = await run({
    'src/collections/Pages.ts':
      "const SLUG = 'pages'\nexport const Pages = { slug: SLUG, fields: [], admin: { livePreview: { url: '/preview' } }, versions: { drafts: { autosave: true } } }\n",
    ...refresh,
  })
  expect(constant.state).toBe('pass')
  const shared = await run({
    'src/collections/admin.ts': "export const previewAdmin = { livePreview: { url: '/preview' } }\n",
    'src/collections/Pages.ts':
      "import { previewAdmin } from './admin'\nexport const Pages = { slug: 'pages', fields: [], admin: { ...previewAdmin }, versions: { drafts: { autosave: true } } }\n",
    'src/collections/Posts.ts':
      "import { previewAdmin } from './admin'\nexport const Posts = { slug: 'posts', fields: [], admin: previewAdmin, versions: { drafts: true } }\n",
    ...refresh,
  })
  expect(shared.evidence).toContain("posts doesn't autosave drafts")
})

test("junk: a field's dbName that happens to sit next to the slug doesn't rename its versions table", async () => {
  const outcome = await run({
    'src/payload.config.ts': config['src/payload.config.ts'],
    'src/collections/Posts.ts':
      "export const Posts = { slug: 'posts', fields: [{ name: 'related', type: 'relationship', relationTo: 'pages', dbName: 'articles' }] }\n",
    'src/migrations/20261208_initial.ts': 'CREATE TABLE "_articles_v" (\n  "autosave" boolean\n);\n',
    ...refresh,
  })
  expect(outcome.evidence).toContain("pages doesn't autosave drafts")
})

test('the previewed collections may come through constants: a named array, spread, or a slug constant', async () => {
  const outcome = await run({
    'src/preview.ts': "export const PAGES_SLUG = 'pages'\nexport const PREVIEW_COLLECTIONS = [PAGES_SLUG, 'posts'] as const\n",
    'src/payload.config.ts':
      'export default buildConfig({ admin: { livePreview: { url: ({ data }) => `/${data.slug}`, collections: [...PREVIEW_COLLECTIONS] } } })\n',
    'src/collections/Pages.ts': "export const Pages = { slug: 'pages', fields: [], versions: { drafts: { autosave: { interval: 375 } } } }\n",
    'src/collections/Posts.ts': "export const Posts = { slug: 'posts', fields: [], versions: { drafts: { autosave: { interval: 375 } } } }\n",
    ...refresh,
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('pages, posts autosave drafts') })
})

test('junk: a constant that names nothing is no list of collections', async () => {
  const outcome = await run({
    'src/payload.config.ts': 'export default buildConfig({ admin: { livePreview: { url: ({ data }) => `/${data.slug}`, collections: UNKNOWN } } })\n',
    'src/collections/Pages.ts': "export const Pages = { slug: 'pages', fields: [], versions: { drafts: { autosave: { interval: 375 } } } }\n",
    ...refresh,
  })
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('without naming the collections it previews') })
})
