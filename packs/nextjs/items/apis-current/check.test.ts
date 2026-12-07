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

test('a current Next 16 app passes all three: nothing removed, nothing deprecated, request APIs awaited', async () => {
  const outcome = await run({
    'next.config.ts': 'export default { turbopack: {} }\n',
    'app/[slug]/page.tsx':
      "import { cookies } from 'next/headers'\nexport default async function Page({ params }: { params: Promise<{ slug: string }> }) {\n  const { slug } = await params\n  const jar = await cookies()\n  return <h1>{slug}{jar.get('theme')?.value}</h1>\n}\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('nothing removed or deprecated') })
})

test('junk: cookies() behind a local wrapper is still a sync read', async () => {
  const outcome = await run({
    'lib/session.ts':
      "import { cookies } from 'next/headers'\nconst jar = () => cookies()\nfunction headersOf() {\n  return cookies()\n}\nexport const token = () => jar().get('token')\nexport const other = () => headersOf().get('x')\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('lib/session.ts:6')
  expect(outcome.evidence).toContain('lib/session.ts:7')
})

test('junk: a deprecated or removed API re-exported through a wrapper file, or read off a namespace, is still found', async () => {
  const outcome = await run({
    'lib/form.ts': "'use client'\nexport { useFormState } from 'react-dom'\n",
    'lib/cache.ts': "import * as cache from 'next/cache'\nexport const refresh = () => cache.revalidateTag('posts')\n",
    'next.config.js': "module.exports = { 'eslint': { ignoreDuringBuilds: true } }\n",
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['lib/form.ts:2', 'lib/cache.ts:2', 'next.config.js:1 (removed: the eslint option']) expect(outcome.evidence).toContain(hit)
})
