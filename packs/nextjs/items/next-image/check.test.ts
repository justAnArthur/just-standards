import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': '{"dependencies":{"next":"16.2.0"}}', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

test('junk: the lint marker without a reason, a file-wide disable, or an <img> made with createElement, fail', async () => {
  const outcome = await run({
    'src/A.tsx': '// eslint-disable-next-line @next/next/no-img-element\nexport const A = () => <img src="/a.png" alt="" />\n',
    'src/B.tsx': '/* eslint-disable @next/next/no-img-element */\nexport const B = () => <p>b</p>\n',
    'src/C.tsx': "import { createElement } from 'react'\nexport const C = () => createElement('img', { src: '/c.png', alt: '' })\n",
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['src/A.tsx:2', 'src/B.tsx:1 (no-img-element turned off', 'src/C.tsx:2']) expect(outcome.evidence).toContain(hit)
})

test("fails on a raw <img>, and accepts the linters' markers with a reason, next/og images and emails", async () => {
  const dir = await gitRepo({
    'package.json': '{"dependencies":{"next":"16.2.0"}}',
    'src/Header.tsx': 'export const Header = () => (\n  <a>\n    <img\n      src="/logo.png"\n    />\n  </a>\n)\n',
    'src/Pixel.tsx':
      'export const Pixel = () => (\n  // eslint-disable-next-line @next/next/no-img-element -- a tracking pixel the optimizer must not proxy\n  <img src="https://t.example/p.gif" alt="" />\n)\n',
    'app/opengraph-image.tsx': 'export default () => <img src="x" />\n',
    'app/card/route.tsx': 'import { ImageResponse } from \'next/og\'\nexport const GET = () => new ImageResponse(<img src="x" />)\n',
    'emails/Welcome.tsx': 'export default () => <img src="x" />\n',
    'src/Hero.tsx': 'import Image from \'next/image\'\nexport const Hero = () => <Image src="/a.png" alt="" width={1} height={1} />\n',
    'src/Hero.test.tsx': 'test(() => <img src="x" />)\n',
  })
  dirs.push(dir)
  expect(await check(contextOf({ path: dir }))).toEqual({ state: 'fail', evidence: 'raw <img> instead of next/image: src/Header.tsx:3' })
})
