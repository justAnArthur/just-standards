import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import structuredData, { blockProblems } from './check.ts'

const ld = (text: string) => `<script type="application/ld+json">${text}</script>`
const org = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Acme', url: 'https://acme.sk' })
const graph = JSON.stringify({
  '@context': { '@vocab': 'https://schema.org/' },
  '@graph': [
    { '@type': 'WebSite', name: 'Acme' },
    { '@type': ['LocalBusiness', 'AutoRental'], name: 'Acme Letisko' },
  ],
})
const good = site({ '/': html(`<title>Acme</title>${ld(org)}`), '/fleet': html(`<title>Fleet</title>${ld(graph)}`) })
// the cheapest hacks: a block pasted with a trailing comma and single quotes, and one without a context or type
const broken = site({
  '/': html(`<title>Acme</title>${ld(`{'@context': 'https://schema.org', '@type': 'Organization', name: 'Acme',}`)}`),
  '/fleet': html(`<title>Fleet</title>${ld(JSON.stringify({ name: 'Acme Letisko', address: 'Ivanská cesta 1' }))}`),
})
const none = site({ '/': html('<title>Acme</title>') })
afterAll(() => [good, broken, none].forEach(s => s.server.stop(true)))

test('JSON-LD that parses, with a schema.org context and types (in a @graph too), passes', async () => {
  expect(await structuredData(good.ctx())).toEqual({ state: 'pass', evidence: 'every JSON-LD block parses and names schema.org types (2 blocks on 2 pages)' })
})

test('junk: a block that is not JSON, and a node without @context or @type, fail', async () => {
  const outcome = await structuredData(broken.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("/: a JSON-LD block isn't JSON")
  expect(outcome.evidence).toContain('/fleet: a node has no schema.org @context; a node ("Acme Letisko") has no @type')
})

test('a context naming another vocabulary is no schema.org', () => {
  expect(blockProblems(JSON.stringify({ '@context': 'https://example.org/vocab', '@type': 'Thing' }))).toEqual(['Thing has no schema.org @context'])
})

test('a site without JSON-LD has nothing to judge here', async () => {
  expect((await structuredData(none.ctx())).state).toBe('na')
})
