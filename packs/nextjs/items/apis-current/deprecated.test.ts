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

test('names deprecated APIs with their replacement', async () => {
  const outcome = await run({
    'next.config.ts':
      "export default {\n  experimental: {\n    turbopackFileSystemCacheForDev: false,\n    turbopack: { rules: {} },\n    serverComponentsExternalPackages: ['sharp'],\n  },\n}\n",
    'app/page.tsx':
      "import Image from 'next/image'\nimport { unstable_cacheLife as cacheLife } from 'next/cache'\nexport const runtime = 'edge'\nexport default function Page() {\n  return <Image\n    src=\"/a.png\"\n    alt=\"\"\n    priority\n  />\n}\n",
    'components/Form.tsx': "'use client'\nimport { useFormState } from 'react-dom'\n",
  })
  expect(outcome.state).toBe('fail')
  for (const hit of [
    'next.config.ts:4 (deprecated: experimental.turbopack',
    'next.config.ts:5 (deprecated: experimental.serverComponentsExternalPackages',
    'app/page.tsx:2 (deprecated: unstable_cacheLife',
    "app/page.tsx:3 (deprecated: runtime 'edge'",
    'app/page.tsx:5 (deprecated: Image priority',
  ])
    expect(outcome.evidence).toContain(hit)
})

test('priority={false}, preload and a top-level turbopack pass; 15 apps keep priority', async () => {
  const page =
    'import Image from \'next/image\'\nexport default () => <><Image src="/a.png" alt="" preload /><Image src="/b.png" alt="" priority={false} /></>\n'
  expect((await run({ 'next.config.ts': 'export default { turbopack: {} }\n', 'app/page.tsx': page })).state).toBe('pass')
  expect(
    (await run({ 'app/page.tsx': 'import Image from \'next/image\'\nexport default () => <Image src="/a.png" alt="" priority />\n' }, '15.5.0')).state,
  ).toBe('pass')
})

test('junk: priority on next/image rendered under an alias, a prop defaulted to it, fails on 16 (precision corpus, fluid)', async () => {
  const media =
    'import NextImage from \'next/image\'\nexport const ImageMedia = (props) => {\n  const { ImageComponent = NextImage, priority } = props\n  return (\n    <ImageComponent\n      src="/a.png"\n      alt=""\n      priority={priority}\n    />\n  )\n}\n'
  const outcome = await run({ 'components/media.tsx': media }, '16.3.5')
  expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('components/media.tsx:5 (deprecated: Image priority') })
  const assigned =
    'import NextImage from \'next/image\'\nconst blur = src ? a\n  : b\n\nconst Img = NextImage\nexport default () => <Img src="/a.png" alt="" priority />\n'
  expect((await run({ 'components/img.tsx': assigned }, '16.3.5')).state).toBe('fail')
  expect((await run({ 'components/media.tsx': media.replace('priority={priority}', 'preload={priority}') }, '16.3.5')).state).toBe('pass')
})

test("junk: revalidateTag with one argument, a call's result included, needs a cacheLife profile in 16; with one it passes", async () => {
  const action = (call: string) => `'use server'\nimport { revalidateTag } from 'next/cache'\nexport async function save() {\n  ${call}\n}\n`
  const outcome = await run({ 'app/actions.ts': action("revalidateTag(tagFor('posts'))") })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('app/actions.ts:4 (removed: revalidateTag needs a cacheLife profile')
  expect(outcome.evidence?.match(/app\/actions\.ts:4/g)).toHaveLength(1)
  expect((await run({ 'app/actions.ts': action("revalidateTag('posts', 'max')") })).state).toBe('pass')
  expect((await run({ 'app/actions.ts': action("revalidateTag('posts')") }, '15.5.0')).state).toBe('pass')
})

test('a 16.0.0 prerelease is held to what it already had (review of PR 87): priority from beta.0, stable cacheLife from canary.7', async () => {
  const page =
    'import Image from \'next/image\'\nimport { unstable_cacheLife } from \'next/cache\'\nexport default () => <Image src="/a.png" alt="" priority />\n'
  const beta = await run({ 'app/page.tsx': page }, '16.0.0-beta.0')
  expect(beta.state).toBe('fail')
  expect(beta.evidence).toContain('app/page.tsx:3 (deprecated: Image priority')
  expect(beta.evidence).not.toContain('unstable_cacheLife')
  const canary = await run({ 'app/page.tsx': page }, '16.0.0-canary.7')
  expect(canary.evidence).toContain('app/page.tsx:2 (deprecated: unstable_cacheLife')
  expect((await run({ 'app/page.tsx': page }, '15.6.0-canary.60')).state).toBe('pass')
})
