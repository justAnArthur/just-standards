import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = {}, scripts: Record<string, string> = {}) => {
  const manifest = { scripts, dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const media = { 'src/collections/Media.ts': 'export const Media = { slug: "media", upload: true }' }
const s3 = { '@payloadcms/storage-s3': '3.94.0' }
const configured =
  's3Storage({\n  collections: { media: true },\n  bucket: process.env.S3_BUCKET,\n  config: { region: process.env.S3_REGION, credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } },\n})'

test('passes an upload collection stored through an adapter configured from the environment', async () => {
  expect(await run({ ...media, 'src/plugins.ts': configured }, s3)).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('uploads (media) go through @payloadcms/storage-s3'),
  })
})

test('fails uploads on disk, and an adapter installed but never set up', async () => {
  const disk = { 'src/collections/Media.ts': 'export const Media = { slug: "media", upload: { staticDir: "media" } }' }
  expect((await run(disk)).evidence).toContain('stores files on the server disk')
  expect((await run(disk, s3)).evidence).toContain('no code sets it up')
})

test('without an upload collection the item is not applicable', async () => {
  expect(await run({ 'src/collections/Pages.ts': 'export const Pages = { slug: "pages" }' })).toEqual({ state: 'na', evidence: 'no upload collection' })
})

test('junk: an adapter listed with an empty bucket and no credentials fails', async () => {
  const outcome = await run({ ...media, 'src/plugins.ts': "s3Storage({ collections: { media: true }, bucket: '', config: {} })" }, s3)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('bucket is empty')
  expect(outcome.evidence).toContain('nothing in it comes from the environment')
})

test('junk: an adapter turned off, storing another collection, or with a key in the code, fails', async () => {
  const off = await run({ ...media, 'src/plugins.ts': configured.replace('collections:', 'enabled: false,\n  collections:') }, s3)
  expect(off.evidence).toContain('turned off')
  const other = await run({ ...media, 'src/plugins.ts': configured.replace('media: true', 'files: true') }, s3)
  expect(other.evidence).toContain('no working storage adapter stores media')
  const literal = await run({ ...media, 'src/plugins.ts': configured.replace('process.env.S3_SECRET_ACCESS_KEY', "'abc123secret'") }, s3)
  expect(literal.evidence).toContain('secretAccessKey is written in the code')
  expect(literal.evidence).not.toContain('abc123secret')
})

const env = (name: string) => `bucket: process.env.${name}_BUCKET, config: { credentials: { secretAccessKey: process.env.${name}_SECRET } }`

test('one payload.config.ts with users, pages and media: only media is an upload collection', async () => {
  const config = `export default buildConfig({
  collections: [
    { slug: 'users', auth: true, fields: [{ name: 'avatar', type: 'upload', relationTo: 'media' }] },
    { slug: 'pages', fields: [] },
    { slug: 'media', upload: { mimeTypes: ['image/*'] } },
  ],
  plugins: [s3Storage({ collections: { media: true }, ${env('S3')} })],
})`
  expect(await run({ 'src/payload.config.ts': config }, s3)).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('uploads (media) go through'),
  })
})

test('nested options keep the next key, and [Media.slug] resolves to the collection it names', async () => {
  const docs = { 'src/collections/Docs.ts': 'export const Docs: CollectionConfig = { slug: "docs", upload: true }' }
  const nested = await run({ ...media, ...docs, 'src/plugins.ts': `s3Storage({ collections: { media: { prefix: 'm' }, docs: true }, ${env('S3')} })` }, s3)
  expect(nested.state).toBe('pass')
  const computed = await run(
    { ...media, ...docs, 'src/plugins.ts': `s3Storage({ collections: { [Media.slug]: true, [Docs.slug]: { prefix: 'd' } }, ${env('S3')} })` },
    s3,
  )
  expect(computed).toEqual({ state: 'pass', evidence: expect.stringMatching(/uploads \((media, docs|docs, media)\)/) })
})

test('two adapters for two collections pass together', async () => {
  const docs = { 'src/collections/Docs.ts': 'export const Docs = { slug: "docs", upload: true }' }
  const plugins = `[s3Storage({ collections: { media: true }, ${env('S3')} }), vercelBlobStorage({ collections: { docs: true }, token: process.env.BLOB_READ_WRITE_TOKEN })]`
  const outcome = await run({ ...media, ...docs, 'src/plugins.ts': plugins }, { ...s3, '@payloadcms/storage-vercel-blob': '3.94.0' })
  expect(outcome.state).toBe('pass')
})

test('junk: two adapters, one storing media and one broken for docs, fail', async () => {
  const docs = { 'src/collections/Docs.ts': 'export const Docs = { slug: "docs", upload: true }' }
  const plugins = `[s3Storage({ collections: { media: true }, ${env('S3')} }), vercelBlobStorage({ collections: { docs: true }, token: '' })]`
  const outcome = await run({ ...media, ...docs, 'src/plugins.ts': plugins }, { ...s3, '@payloadcms/storage-vercel-blob': '3.94.0' })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('token is empty')
  expect(outcome.evidence).toContain('no working storage adapter stores docs')
})
