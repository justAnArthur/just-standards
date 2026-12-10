import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cellsOf, checkBusiness, selectCells, statusOf } from './cells.ts'
import { loadWorkspace, type Result, type Workspace } from '../workspace/index.ts'
import { fixPrompt } from '../fix/index.ts'

const page = (origin: string) => `<!doctype html><html lang="en"><head>
<title>Widgets for every workshop · Acme</title>
<meta name="description" content="Acme makes widgets that fit every workshop, shipped in a day across Europe.">
<link rel="canonical" href="https://acme.example/">
<meta property="og:video" content="${origin}/og/loop.mp4"><meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="1280"><meta property="og:video:height" content="720">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
</head><body></body></html>`

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/') return new Response(page(new URL(request.url).origin), { headers: { 'content-type': 'text/html' } })
    if (path === '/og/loop.mp4') return new Response(new Uint8Array(10), { headers: { 'content-type': 'video/mp4' } })
    return new Response('nope', { status: 404 })
  },
})

let dir = ''
let ws: Workspace

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-'))
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    `id: acme
name: Acme
assets:
  - { id: site, kind: website, url: "http://localhost:${server.port}" }
  - { id: repo, kind: repo, repo: acme/widgets }
packs: [website]
waivers:
  - { item: security/headers, reason: GitHub Pages }
`,
  )
  ws = await loadWorkspace(dir)
})

afterAll(async () => {
  server.stop()
  await rm(dir, { recursive: true })
})

describe('cells', () => {
  test('an adopted pack applies its items to assets of a matching kind only', () => {
    const cells = cellsOf(ws.businesses[0]!, ws)
    // website is gone; its 16 items (meta-basics dropped, theme-color merged into manifest) live in seo, sharing, security,
    // brand, content, accessibility, ai-visibility and ops
    expect(cells).toHaveLength(16)
    expect(cells.every(cell => cell.asset.id === 'site')).toBe(true)
  })

  test('a selection narrows to the named items and asset', () => {
    const cells = selectCells(ws.businesses[0]!, ws, { items: ['seo/organization'], asset: 'site' })
    expect(cells.map(cell => `${cell.asset.id} ${cell.item.key}`)).toEqual(['site seo/organization'])
    expect(selectCells(ws.businesses[0]!, ws, {})).toHaveLength(16)
  })

  test('a named item the business does not adopt is an error, never an empty run', () => {
    expect(() => selectCells(ws.businesses[0]!, ws, { items: ['code-quality/lint'] })).toThrow("acme doesn't adopt code-quality/lint")
  })

  test('an adopted item no chosen asset can have is an error', () => {
    expect(() => selectCells(ws.businesses[0]!, ws, { items: ['seo/organization'], asset: 'repo' })).toThrow(
      "seo/organization doesn't apply to acme/repo",
    )
  })

  test('an asset the business does not have is an error', () => {
    expect(() => selectCells(ws.businesses[0]!, ws, { asset: 'code' })).toThrow('acme has no asset code')
  })

  test('checks run, results are saved, and status reads them back', async () => {
    const business = ws.businesses[0]!
    const wanted = ['seo/organization', 'ai-visibility/llms-txt', 'security/headers']
    const cells = cellsOf(business, ws).filter(cell => wanted.includes(cell.item.key))
    const seen: Result[] = []
    await checkBusiness(ws, business, cells, result => seen.push(result))

    const by = Object.fromEntries(seen.map(result => [result.item, result]))
    // the waived one isn't checked
    expect(Object.keys(by)).toHaveLength(2)
    // an Organization with only a name, and no WebSite, is the junk the strict item fails
    expect(by['seo/organization']?.state).toBe('fail')
    expect(by['ai-visibility/llms-txt']?.state).toBe('fail')
    expect(by['ai-visibility/llms-txt']?.evidence).toContain('answered 404')

    const status = Object.fromEntries((await statusOf(ws, business)).map(cell => [cell.item, cell.state]))
    expect(status['seo/organization']).toBe('fail')
    expect(status['security/headers']).toBe('waived')
    expect(status['brand/icons']).toBe('unchecked')
  })

  test('the fix prompt carries the evidence, the recipe and the house rules', async () => {
    const prompt = await fixPrompt(ws, ws.businesses[0]!, 'site', ['ai-visibility/llms-txt'], 'standards/llms-txt')
    expect(prompt).toContain('answered 404')
    expect(prompt).toContain('llmstxt.org')
    expect(prompt).toContain('`standards/llms-txt`')
    expect(prompt).toContain('No `Co-Authored-By`')
  })
})
