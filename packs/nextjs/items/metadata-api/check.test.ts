import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': '{"dependencies":{"next":"16.0.0"}}', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const layout = (metadata: string) => `${metadata}\nexport default ({ children }) => <html lang="en"><body>{children}</body></html>\n`

test('fails on a hand-written <head> and next/head in app/', async () => {
  const outcome = await run({
    'app/layout.tsx':
      'export const metadata = {}\nexport default ({ children }) => (\n  <html>\n    <head>\n      <meta name="x" content="y" />\n    </head>\n  </html>\n)\n',
    'app/about/page.tsx': "import Head from 'next/head'\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('app/about/page.tsx:1, app/layout.tsx:4, app/layout.tsx:5')
})

test('a root layout with a title and description passes, from a literal, a helper or generateMetadata; an SVG <title> is fine', async () => {
  const icon = 'export const Logo = () => <svg><title>Logo</title></svg>\n'
  const literal = layout("export const metadata: Metadata = { title: { default: 'Acme', template: '%s | Acme' }, description: 'Bikes to rent in Bratislava' }")
  expect(await run({ 'app/layout.tsx': literal, 'src/components/Logo.tsx': icon })).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('app/layout.tsx (metadata with a title and description)'),
  })
  expect((await run({ 'app/layout.tsx': layout('export const metadata = siteMetadata()') })).state).toBe('pass')
  const dynamic = layout(
    'export async function generateMetadata() {\n  const site = await settings()\n  return { title: site.name, description: site.tagline }\n}',
  )
  expect((await run({ 'app/[locale]/layout.tsx': dynamic })).state).toBe('pass')
})

test('fails when no root layout exports metadata', async () => {
  expect((await run({ 'app/layout.tsx': layout('') })).evidence).toContain('exports neither metadata nor generateMetadata')
})

test('a pages-router app passes: next/head is its API', async () => {
  expect((await run({ 'pages/index.tsx': "import Head from 'next/head'\n" })).state).toBe('pass')
})

test('junk: an empty metadata export, or one with blank values, fails', async () => {
  expect(await run({ 'app/layout.tsx': layout('export const metadata = {}') })).toEqual({
    state: 'fail',
    evidence: 'app/layout.tsx: its metadata has no title or description',
  })
  expect((await run({ 'app/layout.tsx': layout("export const metadata = { title: ' ', description: '' }") })).state).toBe('fail')
  expect((await run({ 'app/layout.tsx': layout('export async function generateMetadata() {\n  return {}\n}') })).state).toBe('fail')
})

test('junk: head tags moved out of app/ into a shared component still fail', async () => {
  const outcome = await run({
    'app/layout.tsx': layout("import { Seo } from '../src/components/Seo'\nexport const metadata = { title: 'Acme', description: 'Bikes' }"),
    'src/components/Seo.tsx':
      'export const Seo = () => <>\n  <title>Acme</title>\n  <link rel="canonical" href="https://acme.test/" />\n  <meta property="og:title" content="Acme" />\n</>\n',
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['src/components/Seo.tsx:2', 'src/components/Seo.tsx:3', 'src/components/Seo.tsx:4']) expect(outcome.evidence).toContain(hit)
})

// payload-www's root layout factory renders <html>; Payload's admin layout renders it through RootLayout, its pages export generateMetadata
const factoryLayout = (metadata: string) =>
  `import { createRootLayoutExports } from '@justanarthur/payload-www/render-pages'\nimport type { Metadata } from 'next'\n${metadata}\nconst { default: RootLayout, generateStaticParams } = createRootLayoutExports({}, {})\nexport { generateStaticParams }\nexport default RootLayout\n`
const payloadAdmin = {
  'src/app/(payload)/layout.tsx':
    "import { RootLayout } from '@payloadcms/next/layouts'\nconst Layout = ({ children }) => <RootLayout config={config}>{children}</RootLayout>\nexport default Layout\n",
  'src/app/(payload)/admin/[[...segments]]/page.tsx':
    "import { generatePageMetadata } from '@payloadcms/next/views'\nexport const generateMetadata = ({ params }) => generatePageMetadata({ config, params })\nexport default () => null\n",
}
const siteMetadata =
  "export const metadata: Metadata = {\n  title: {\n    default: 'UTEG',\n    template: '%s · UTEG',\n  },\n  description: 'Tools that improve how your business runs',\n}"

test('a root layout from an imported factory (payload-www) or layout (Payload admin) passes, with a multi-line title', async () => {
  const outcome = await run({ 'src/app/(frontend)/[locale]/layout.tsx': factoryLayout(siteMetadata), ...payloadAdmin })
  expect(outcome).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('<html> from createRootLayoutExports from @justanarthur/payload-www/render-pages'),
  })
  expect(outcome.evidence).toContain('src/app/(payload)/layout.tsx (<html> from RootLayout from @payloadcms/next/layouts; metadata in every page under it)')
  const reexported = { 'app/layout.tsx': `export { default } from '@acme/site/layout'\n${siteMetadata.replace(': Metadata', '')}\n` }
  expect((await run(reexported)).state).toBe('pass')
})

test("a root layout that exports the factory's default and metadata in one destructuring passes", async () => {
  const shared = `import { createRootLayoutExports } from '@justanarthur/payload-www/render-pages'\nimport configPromise from '@payload-config'\nimport '../app.css'\n\nexport const { default: RootLayout, metadata, generateMetadata, generateStaticParams } = createRootLayoutExports(\n  { _payloadConfig: configPromise },\n  { htmlAttrs: (locale) => ({ lang: locale }) },\n)\n`
  expect(await run({ 'src/app/(frontend)/[locale]/layout.tsx': shared, ...payloadAdmin })).toEqual({
    state: 'pass',
    evidence: expect.stringContaining(
      'src/app/(frontend)/[locale]/layout.tsx (<html> from createRootLayoutExports from @justanarthur/payload-www/render-pages; metadata and generateMetadata from createRootLayoutExports())',
    ),
  })
  // destructured first, exported by name; or re-exported from the helper
  const later = factoryLayout('')
    .replace('generateStaticParams }', 'generateStaticParams, generateMetadata }')
    .replace('export { generateStaticParams }', 'export { generateStaticParams, generateMetadata }')
  expect((await run({ 'app/layout.tsx': later })).state).toBe('pass')
  const reexported = factoryLayout("export { metadata } from '@justanarthur/payload-www/metadata'")
  expect((await run({ 'app/layout.tsx': reexported })).evidence).toContain('metadata re-exported from @justanarthur/payload-www/metadata')
})

test('junk: metadata destructured from the factory but never exported still fails', async () => {
  const unexported = factoryLayout('').replace('generateStaticParams }', 'generateStaticParams, metadata }')
  expect(await run({ 'app/layout.tsx': unexported, 'app/page.tsx': 'export default () => <h1>Hi</h1>\n' })).toEqual({
    state: 'fail',
    evidence: 'app/layout.tsx exports neither metadata nor generateMetadata',
  })
})

test('junk: a factory layout does not excuse head tags by hand, an empty title, or no metadata anywhere', async () => {
  const head = await run({
    'src/app/(frontend)/[locale]/layout.tsx': factoryLayout(siteMetadata),
    'src/components/Head.tsx': 'export const Head = () => <head>\n  <title>UTEG</title>\n</head>\n',
  })
  expect(head.state).toBe('fail')
  expect(head.evidence).toContain('src/components/Head.tsx:1')
  const blank = await run({ 'app/layout.tsx': factoryLayout("export const metadata = { title: { default: '' }, description: 'Tools' }") })
  expect(blank).toEqual({ state: 'fail', evidence: 'app/layout.tsx: its metadata has no title' })
  const none = await run({ 'app/layout.tsx': factoryLayout(''), 'app/page.tsx': 'export default () => <h1>Hi</h1>\n' })
  expect(none).toEqual({ state: 'fail', evidence: 'app/layout.tsx exports neither metadata nor generateMetadata' })
  const local = await run({
    'app/layout.tsx': "export const metadata = { title: 'Acme', description: 'Bikes' }\nexport default ({ children }) => <div>{children}</div>\n",
  })
  expect(local).toEqual({ state: 'fail', evidence: 'app/layout.tsx renders no <html>, itself or through an imported layout' })
})

test("global-error's <title> passes: Next supports no metadata there; other head tags, or a <title> elsewhere, still fail", async () => {
  const meta = "export const metadata = { title: 'Acme', description: 'Car rental in Bratislava.' }"
  const globalError = (head: string) =>
    `'use client'\nexport default function GlobalError() {\n  return <html lang="en"><body>${head}<h1>Something went wrong</h1></body></html>\n}\n`
  const ok = await run({ 'src/app/layout.tsx': layout(meta), 'src/app/global-error.tsx': globalError('<title>Error</title>') })
  expect(ok.state).toBe('pass')
  const meta2 = await run({ 'src/app/layout.tsx': layout(meta), 'src/app/global-error.tsx': globalError('<meta name="robots" content="noindex" />') })
  expect(meta2.state).toBe('fail')
  const elsewhere = await run({
    'src/app/layout.tsx': layout(meta),
    'src/app/blog/global-error.tsx': globalError('<title>Error</title>'),
  })
  expect(elsewhere.state).toBe('fail')
})
