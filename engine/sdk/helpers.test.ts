// The SDK helpers packs had copied (review of the free scan, item 5): the stand-in judge, the DNS lookup, the page's
// own JSON-LD nodes; and what repo checks re-derived: the verdict-to-outcome mapping, evidence wording, deployed
// source. Each through the path a pack imports it from.
import { afterAll, describe, expect, test } from 'bun:test'
import { ai, type Context, lookup, runCheck } from './index.ts'
import { rm } from 'node:fs/promises'
import { inRepo } from './code/checkout.ts'
import { listed as execListed } from './code/exec.ts'
import { isDeployed, isSource, NOT_DEPLOYED } from './code/modules.ts'
import { listed, plural } from './evidence.ts'
import { isNested, jsonLdNodes, ownJsonLdNodes } from './web/text.ts'
import { contextOf, gitRepo } from './testing/repo.ts'
import { fakeJudge } from './testing/judge.ts'
import { html, site } from './testing/web.ts'
import { setEnv } from '../core/env/index.ts'
import type { LoadedItem } from '../core/workspace/index.ts'

describe('fakeJudge', () => {
  const page = site({ '/': html('', '<h1>Car hire in Bratislava</h1><p>Book a car in a minute.</p>') })
  afterAll(() => page.server.stop(true))
  const judged = { kind: 'ai' as const, model: 'haiku', prompt: 'Judge the heading.', pages: ['/'] }

  test('answers the verdict whose text is in the prompt, else the last; the check reads it as a real one', async () => {
    const judge = await fakeJudge(
      { when: 'Judge the footer', state: 'fail', evidence: 'No footer.', quote: '' },
      { state: 'pass', evidence: 'Clear.', quote: 'Car hire in Bratislava', cost_usd: 0.002 },
    )
    try {
      const outcome = await ai(judged, page.ctx('/', { key: 'content/hero', cost: 'model' }))
      expect(outcome).toMatchObject({ state: 'pass', cost_usd: 0.002 })
      expect(await judge.prompt()).toContain('Judge the heading.')
      // it says a version the engine lets judge, as a real claude does
      expect(Bun.spawnSync([process.env.STANDARDS_CLAUDE_BIN!, '--version']).stdout.toString()).toMatch(/^\d+\.\d+\.\d+ \(Claude Code\)\n$/)
      expect((await ai({ ...judged, prompt: 'Judge the footer.' }, page.ctx('/', { cost: 'model' }))).state).toBe('fail')
    } finally {
      await judge.done()
    }
  })

  test("a made-up quote is still no pass: the stand-in doesn't get past the engine's quote rule", async () => {
    const judge = await fakeJudge({ state: 'pass', evidence: 'Fine.', quote: 'Words that are not on the page at all' })
    try {
      expect((await ai(judged, page.ctx('/', { cost: 'model' }))).state).toBe('error')
    } finally {
      await judge.done()
    }
  })

  test('done() puts STANDARDS_CLAUDE_BIN back', async () => {
    const before = process.env.STANDARDS_CLAUDE_BIN
    const judge = await fakeJudge({ state: 'fail', evidence: 'No.', quote: '' })
    expect(process.env.STANDARDS_CLAUDE_BIN).not.toBe(before)
    await judge.done()
    expect(process.env.STANDARDS_CLAUDE_BIN).toBe(before)
  })
})

describe('lookup', () => {
  // a DNS-over-HTTPS resolver: acme.test has records, gone.test doesn't exist, broken.test fails
  const resolver = Bun.serve({
    port: 0,
    fetch(request) {
      const name = new URL(request.url).searchParams.get('name')
      if (name === 'broken.test') return Response.json({ Status: 2 })
      if (name === 'gone.test') return Response.json({ Status: 3 })
      if (name === '_dmarc.acme.test') return Response.json({ Status: 0 })
      return Response.json({
        Status: 0,
        Answer: [
          { type: 16, data: '"v=spf1 " "-all"' },
          { type: 5, data: 'other.test.' },
        ],
      })
    },
  })
  const restore = setEnv({ STANDARDS_DOH_URL: `http://localhost:${resolver.port}/dns-query` })
  afterAll(() => {
    restore()
    resolver.stop(true)
  })

  test("a name's records of one type, TXT parts joined", async () => {
    expect(await lookup('acme.test', 'TXT')).toEqual(['v=spf1 -all'])
  })

  test('no record, or no such name, is none', async () => {
    expect(await lookup('_dmarc.acme.test', 'TXT')).toEqual([])
    expect(await lookup('gone.test', 'TXT')).toEqual([])
  })

  test("a resolver that can't answer (SERVFAIL) throws: it is not 'no record'", async () => {
    await expect(lookup('broken.test', 'TXT')).rejects.toThrow('the resolver answered DNS status 2 for TXT broken.test')
  })

  test('the dns kind reports a failed lookup as an error, never a fail', async () => {
    const item = { key: 'security/email-auth', check: { kind: 'dns', records: [{ name: '@', type: 'TXT', expect: { matches: '^v=spf1' } }] } }
    const ctx = (url: string): Context => ({
      business: { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as unknown as Context['business'],
      asset: { id: 'site', kind: 'website', url },
      item: item as unknown as LoadedItem,
    })
    expect((await runCheck(ctx('https://broken.test/'))).state).toBe('error')
    expect((await runCheck(ctx('https://acme.test/'))).state).toBe('pass')
  })
})

describe('ownJsonLdNodes', () => {
  const page = html(
    `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', mainEntity: { '@type': 'Article', headline: 'Hi', author: { '@type': 'Person', name: 'Ada' } } },
        { '@type': 'Organization', name: 'Acme', address: { '@type': 'PostalAddress', addressCountry: 'SK' } },
      ],
    })}</script>`,
  )

  test("the page's own nodes: top level, @graph, mainEntity; never a nested property", async () => {
    const types = (await ownJsonLdNodes(page)).map(node => node['@type']).filter(Boolean)
    expect(types).toEqual(['WebPage', 'Article', 'Organization'])
  })

  test('isNested tells the nodes jsonLdNodes found nested from the rest', async () => {
    const { nodes } = await jsonLdNodes(page)
    expect(nodes.filter(node => !isNested(node)).map(node => node['@type'])).toEqual(['WebPage', 'Organization'])
    expect(nodes.filter(isNested).map(node => node['@type'])).toEqual(['Article', 'Person', 'PostalAddress'])
  })
})

describe('inRepo', () => {
  const dirs: string[] = []
  afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

  test('turns each verdict into the outcome of that state, its text the evidence, and judges the checkout', async () => {
    const dir = await gitRepo({ 'src/app.ts': 'export {}\n' })
    dirs.push(dir)
    const ctx = contextOf({ path: dir })
    expect(await inRepo(ctx, async co => ({ fail: co.files.join() }))).toEqual({ state: 'fail', evidence: 'src/app.ts' })
    expect(await inRepo(ctx, async () => ({ pass: 'clean' }))).toEqual({ state: 'pass', evidence: 'clean' })
    expect(await inRepo(ctx, async () => ({ na: 'no Payload' }))).toEqual({ state: 'na', evidence: 'no Payload' })
    expect(await inRepo(ctx, async () => ({ error: 'unreadable' }))).toEqual({ state: 'error', evidence: 'unreadable' })
    expect(await inRepo(ctx, async () => ({ error: 'needs a local checkout', reason: 'prerequisite' }))).toEqual({
      state: 'error',
      evidence: 'needs a local checkout',
      reason: 'prerequisite',
    })
  })

  test("an asset without a checkout is the checkout's error, and the judge never runs", async () => {
    let judged = false
    const outcome = await inRepo(contextOf({}), async () => {
      judged = true
      return { pass: 'clean' }
    })
    expect(outcome).toMatchObject({ state: 'error', reason: 'prerequisite' })
    expect(judged).toBe(false)
  })
})

describe('evidence', () => {
  test('listed shows the first five and counts the rest; sdk/exec gives the same function', () => {
    const hits = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(listed(hits)).toBe('a; b; c; d; e; and 2 more')
    expect(listed(hits, 7)).toBe('a; b; c; d; e; f; g')
    expect(listed(['a', 'b', 'c'], 2, ', ')).toBe('a, b, and 1 more')
    expect(execListed).toBe(listed)
  })

  test('plural names one or many', () => {
    expect(plural(1, 'file')).toBe('1 file')
    expect(plural(0, 'file')).toBe('0 files')
    expect(plural(2, 'child', 'children')).toBe('2 children')
  })
})

describe('isDeployed', () => {
  test('is source outside tests, mocks, fixtures, examples and scripts folders', () => {
    for (const path of [
      'src/app.ts',
      'apps/web/src/page.tsx',
      'lib/scripted.ts',
      'src/testing.ts',
      // routes and bundled code under names that are test or script folders at a package's root
      'app/scripts/page.tsx',
      'src/app/api/test/route.ts',
      'src/components/scripts/Analytics.tsx',
      'apps/web/app/mocks/page.tsx',
    ])
      expect([path, isDeployed(path)]).toEqual([path, true])
    for (const path of [
      'src/app.test.ts',
      'tests/setup.ts',
      'src/__mocks__/db.ts',
      'src/mocks/db.ts',
      'apps/web/scripts/seed.ts',
      'packages/db/src/tests/setup.ts',
      'e2e/home.ts',
      'test/fixtures/site.ts',
      'src/__fixtures__/a.ts',
      'example/app.ts',
      'scripts/seed.ts',
      'packages/db/script/migrate.ts',
      'src/lib/__fixtures__/a.ts',
      'src/payload-types.ts',
      'README.md',
    ])
      expect([path, isDeployed(path)]).toEqual([path, false])
  })

  test('NOT_DEPLOYED judges any file by its folder', () => {
    expect(NOT_DEPLOYED.test('fixtures/app.yml')).toBe(true)
    expect(NOT_DEPLOYED.test('node_modules/x/package.json')).toBe(true)
    expect(NOT_DEPLOYED.test('config/app.yml')).toBe(false)
  })

  test('isSource still counts scripts and mocks folders', () => {
    expect(isSource('scripts/seed.ts')).toBe(true)
    expect(isSource('src/mocks/db.ts')).toBe(true)
  })
})
