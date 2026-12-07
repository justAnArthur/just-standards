import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': '{"dependencies":{"next":"15.0.0"}}', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

test('fails on a Google Fonts link in a layout or an @import in CSS', async () => {
  const outcome = await run({
    'app/layout.tsx': '<head>\n  <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet" />\n</head>\n',
    'app/globals.css': "@import url('https://fonts.googleapis.com/css2?family=Lora');\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('app/globals.css:1 (@import of https://fonts.googleapis.com/css2?family=Lora)')
  expect(outcome.evidence).toContain('app/layout.tsx:2 (<link> to https://fonts.googleapis.com/css2?family=Inter)')
})

test('passes next/font, a self-hosted @font-face, a commented-out import and a preload of a remote image', async () => {
  const outcome = await run({
    'app/layout.tsx':
      'import { Inter } from \'next/font/google\'\nconst inter = Inter({ subsets: [\'latin\'] })\nexport const Preload = () => <link rel="preload" href="https://cdn.acme.test/hero.jpg" as="image" />\n',
    'app/globals.css':
      "/* @import url('https://fonts.googleapis.com/css2?family=Lora'); */\n@font-face {\n  font-family: Brand;\n  src: url('/fonts/brand.woff2') format('woff2');\n}\n",
  })
  expect(outcome.state).toBe('pass')
})

test('junk: font CSS from a CDN no list names, and @font-face pulling files from another host, fail', async () => {
  const outcome = await run({
    'app/globals.css':
      "@import url('https://cdn.jsdelivr.net/npm/@fontsource/inter/index.css');\n@font-face {\n  font-family: Inter;\n  src: url(https://fonts.gstatic.com/s/inter/v13/inter.woff2) format('woff2');\n}\n",
    'app/layout.tsx': '<head>\n  <link rel="stylesheet" href="https://rsms.me/inter/inter.css" />\n</head>\n',
  })
  expect(outcome.state).toBe('fail')
  for (const hit of [
    'app/globals.css:1 (@import',
    'app/globals.css:2 (@font-face from https://fonts.gstatic.com',
    'app/layout.tsx:2 (<link> to https://rsms.me',
  ])
    expect(outcome.evidence).toContain(hit)
})
