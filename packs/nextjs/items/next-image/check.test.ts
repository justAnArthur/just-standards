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

const ART_DIRECTED = `import { getImageProps } from 'next/image'

export function Hero() {
  const common = { alt: 'A car on a coast road', sizes: '100vw' }
  const { props: { srcSet: desktop } } = getImageProps({ ...common, width: 1440, height: 875, quality: 80, src: '/hero-desktop.jpg' })
  const { props: mobile } = getImageProps({ ...common, width: 750, height: 1334, quality: 70, src: '/hero-mobile.jpg' })
  const tablet = getImageProps({ ...common, width: 1024, height: 768, src: '/hero-tablet.jpg' })

  return (
    <picture>
      <source media="(min-width: 1000px)" srcSet={desktop} />
      <source media="(min-width: 500px)" srcSet={tablet.props.srcSet} />
      <img {...mobile} style={{ width: '100%', height: 'auto' }} />
    </picture>
  )
}
`

test("an art-directed <picture> whose <img> spreads next/image's getImageProps() result passes", async () => {
  const outcome = await run({
    'src/Hero.tsx': ART_DIRECTED,
    'src/Banner.tsx': `import { getImageProps } from 'next/image'\nexport const Banner = () => {\n  const { props } = getImageProps({ src: '/b.png', alt: '', width: 1, height: 1 })\n  const img = getImageProps({ src: '/c.png', alt: '', width: 1, height: 1 })\n  return <picture><img {...props} /><img alt="" {...img.props} /></picture>\n}\n`,
  })
  expect(outcome.state).toBe('pass')
})

test("junk: an <img> spreading props that aren't getImageProps()'s, or getImageProps from elsewhere, still fails", async () => {
  const outcome = await run({
    'src/Hero.tsx': ART_DIRECTED.replace('<img {...mobile}', '<img {...common}'),
    'src/Other.tsx':
      "import { getImageProps } from './images'\nexport const O = () => {\n  const { props } = getImageProps('/o.png')\n  return <img {...props} />\n}\n",
    'src/Card.tsx': 'export const Card = (props: { src: string }) => <img {...props} alt="" />\n',
  })
  expect(outcome.state).toBe('fail')
  for (const hit of ['src/Hero.tsx:13', 'src/Other.tsx:4', 'src/Card.tsx:1']) expect(outcome.evidence).toContain(hit)
})
