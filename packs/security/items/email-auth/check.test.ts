import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import emailAuth, { walkSpf } from './check.ts'

const DMARC = 'v=DMARC1; p=quarantine; rua=mailto:d@good.test'
// eleven includes of one lookup each, and a chain that adds up past ten through nesting
const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`s${i}.test`, ['v=spf1 ip4:192.0.2.1 -all']]))

// TXT records by name, answered over a fake DNS-over-HTTPS
const records: Record<string, string[]> = {
  'good.test': ['google-site-verification=x', 'v=spf1 include:_spf.mail.test ~all'],
  '_dmarc.good.test': [DMARC],
  '_spf.mail.test': ['v=spf1 include:_netblocks.mail.test a mx -all'],
  '_netblocks.mail.test': ['v=spf1 ip4:192.0.2.0/24 -all'],
  'strict.test': ['v=spf1 redirect=_spf.strict.test'],
  '_spf.strict.test': ['v=spf1 mx -all'],
  '_dmarc.strict.test': ['v=DMARC1; p=reject; pct=100; rua=mailto:r@strict.test'],
  'neutral.test': ['v=spf1 include:_spf.mail.test ?all'],
  '_dmarc.neutral.test': [DMARC],
  'plus.test': ['v=spf1 +all'],
  '_dmarc.plus.test': ['v=DMARC1; sp=reject; p=none'],
  'soft.test': ['v=spf1 mx ~all'],
  '_dmarc.soft.test': ['v=DMARC1; p=quarantine; pct=1'],
  'long.test': [
    `v=spf1 ${Object.keys(many)
      .map(name => `include:${name}`)
      .join(' ')} -all`,
  ],
  '_dmarc.long.test': [DMARC],
  'twice.test': ['v=spf1 mx -all', 'v=spf1 a -all'],
  '_dmarc.twice.test': [DMARC],
  'shop.org.test': ['v=spf1 mx -all'],
  '_dmarc.org.test': ['v=DMARC1; p=reject; sp=none; rua=mailto:r@org.test'],
  ...many,
}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const name = new URL(request.url).searchParams.get('name') ?? ''
    return Response.json({ Status: 0, Answer: (records[name] ?? []).map(data => ({ type: 16, data: `"${data}"` })) })
  },
})
beforeAll(() => {
  process.env.STANDARDS_DOH_URL = `http://localhost:${server.port}/dns`
})
afterAll(() => {
  delete process.env.STANDARDS_DOH_URL
  server.stop(true)
})
const run = (domain: string) => emailAuth({ asset: { id: 'site', kind: 'website', url: `https://www.${domain}` } } as Context)

test('counts the lookups through includes and redirects', async () => {
  expect(await walkSpf('good.test')).toEqual({ lookups: 4, all: '~', problems: [] })
  expect(await walkSpf('strict.test')).toEqual({ lookups: 2, all: '-', problems: [] })
})

test('~all under an enforcing DMARC with rua passes; so does -all through a redirect', async () => {
  expect(await run('good.test')).toEqual({
    state: 'pass',
    evidence: `SPF "v=spf1 include:_spf.mail.test ~all" (4 lookups, ~all); _dmarc.good.test "${DMARC}"`,
  })
  expect((await run('strict.test')).state).toBe('pass')
})

test('junk: ?all passes no longer', async () => {
  expect(await run('neutral.test')).toEqual({ state: 'fail', evidence: 'SPF of neutral.test ends in ?all, so anyone may send as the domain' })
})

test('junk: +all with p=none and sp=reject fails on both', async () => {
  const outcome = await run('plus.test')
  expect(outcome.evidence).toContain('ends in +all')
  expect(outcome.evidence).toContain('_dmarc.plus.test p=none')
})

test('junk: p=quarantine at pct=1 without rua fails, and the ~all with it', async () => {
  const outcome = await run('soft.test')
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('ends in ~all, which only an enforcing DMARC makes hold')
  expect(outcome.evidence).toContain('pct=1')
  expect(outcome.evidence).toContain('no rua=mailto:')
})

test('junk: an SPF over 10 lookups and two SPF records fail', async () => {
  expect((await run('long.test')).evidence).toContain('costs 11 DNS lookups, over 10')
  expect((await run('twice.test')).evidence).toContain('has 2 SPF records')
})

test("a subdomain falls under its organization's DMARC, through sp", async () => {
  expect((await run('shop.org.test')).evidence).toContain('_dmarc.org.test sp=none (for this subdomain)')
})
