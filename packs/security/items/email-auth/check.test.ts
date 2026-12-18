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
  // two includes that share a third: no loop, the shared one counted twice
  'diamond.test': ['v=spf1 include:_a.diamond.test include:_b.diamond.test -all'],
  '_a.diamond.test': ['v=spf1 include:_shared.diamond.test -all'],
  '_b.diamond.test': ['v=spf1 include:_shared.diamond.test -all'],
  '_shared.diamond.test': ['v=spf1 ip4:192.0.2.1 -all'],
  '_dmarc.diamond.test': [DMARC],
  'loop.test': ['v=spf1 include:_spf.loop.test -all'],
  '_spf.loop.test': ['v=spf1 include:loop.test -all'],
  '_dmarc.loop.test': [DMARC],
  // app.acme.test has no SPF, acme.test does and its DMARC rejects for subdomains too
  'acme.test': ['v=spf1 mx -all'],
  '_dmarc.acme.test': ['v=DMARC1; p=reject; rua=mailto:d@acme.test'],
  'lax.test': ['v=spf1 mx -all'],
  '_dmarc.lax.test': ['v=DMARC1; p=reject; sp=none; rua=mailto:d@lax.test'],
  'quiet.test': ['v=spf1 mx -all'],
  // a newsletter sent from a subdomain of acme.test with an SPF of its own
  'mail.acme.test': ['v=spf1 include:_spf.mail.test -all'],
  '_dmarc.quiet.test': ['v=DMARC1; p=reject'],
  ...many,
}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const name = new URL(request.url).searchParams.get('name') ?? ''
    if (name.endsWith('servfail.test')) return Response.json({ Status: 2 })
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
// a newsletter asset names its sending domain by its URL's host
const sending = (domain: string) => emailAuth({ asset: { id: 'mail', kind: 'newsletter', url: `https://${domain}` } } as Context)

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

test('p=quarantine at pct=1 passes with a note: pct is optional (RFC 7489 §6.3), a rollout step, not a fault', async () => {
  const outcome = await run('soft.test')
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('_dmarc.soft.test pct=1, so the policy applies to only part of the mail failing DMARC')
})

test('p=reject without rua protects: it passes, the missing reports a note', async () => {
  const outcome = await run('quiet.test')
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toEndWith('To improve: _dmarc.quiet.test has no rua=mailto:, so nobody sees who sends as the domain')
})

test('a resolver failure is an error, not a missing record', async () => {
  expect((await run('servfail.test')).state).toBe('error')
})

test('junk: an SPF over 10 lookups and two SPF records fail', async () => {
  expect((await run('long.test')).evidence).toContain('costs 11 DNS lookups, over 10')
  expect((await run('twice.test')).evidence).toContain('has 2 SPF records')
})

test("a subdomain falls under its organization's DMARC, through sp", async () => {
  expect((await run('shop.org.test')).evidence).toContain('_dmarc.org.test sp=none (for this subdomain)')
})

test('two includes sharing a third are no loop; their lookups all count', async () => {
  expect(await walkSpf('diamond.test')).toEqual({ lookups: 4, all: '-', problems: [] })
  expect((await run('diamond.test')).state).toBe('pass')
})

test('junk: an SPF that includes its own ancestor loops', async () => {
  expect((await run('loop.test')).evidence).toContain('SPF of loop.test loops')
})

test("a subdomain that sends no mail passes on the organization's SPF under an enforcing DMARC", async () => {
  expect(await run('app.acme.test')).toEqual({
    state: 'pass',
    evidence:
      'SPF of acme.test (app.acme.test has none and sends no mail) "v=spf1 mx -all" (1 lookups, -all); _dmarc.acme.test "v=DMARC1; p=reject; rua=mailto:d@acme.test"',
  })
})

test('junk: a subdomain without SPF whose inherited DMARC is sp=none fails', async () => {
  const outcome = await run('app.lax.test')
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('app.lax.test has no SPF record')
  expect(outcome.evidence).toContain('sp=none (for this subdomain)')
})

test("sp=none on the domain itself is a note, not a fail: sp is optional (RFC 7489 §6.3) and the domain's own mail is enforced", async () => {
  const outcome = await run('lax.test')
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('To improve: _dmarc.lax.test sp=none asks receivers to deliver mail failing DMARC from subdomains')
})

test("a newsletter asset's sending domain is checked like a site's domain", async () => {
  expect(await sending('good.test')).toEqual({
    state: 'pass',
    evidence: `SPF "v=spf1 include:_spf.mail.test ~all" (4 lookups, ~all); _dmarc.good.test "${DMARC}"`,
  })
  expect((await sending('neutral.test')).evidence).toBe('SPF of neutral.test ends in ?all, so anyone may send as the domain')
})

test("junk: a sending subdomain without SPF of its own fails, even when the organization's SPF and DMARC hold", async () => {
  const outcome = await sending('news.acme.test')
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('news.acme.test has no SPF record')
})

test('a sending subdomain with an SPF of its own passes under the DMARC it inherits', async () => {
  expect(await sending('mail.acme.test')).toMatchObject({ state: 'pass' })
})
