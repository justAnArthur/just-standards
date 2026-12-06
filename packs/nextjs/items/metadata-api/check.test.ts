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
