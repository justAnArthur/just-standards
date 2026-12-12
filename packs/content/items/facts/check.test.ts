import { afterAll, expect, test } from 'bun:test'
import { survey } from 'just-standards/sdk/places'
import { html, kept, ld, neglected, site } from 'just-standards/sdk/testing/places'
import { fakeJudge } from '../../judge.ts'
import facts, { contactProblem, napProblems } from './check.ts'

// The AI's answer is not tested here (it needs `claude`); the comparison that runs before it is.
const good = kept()
const bad = neglected()
// the cheapest hack: JSON-LD with a phone and an address the visitor never reads, the address in a hidden element
const junk = site({
  '/': html(
    ld({
      '@type': 'AutoRental',
      name: 'Acme',
      telephone: '+421 900 111 222',
      address: { '@type': 'PostalAddress', streetAddress: 'Hlavná 1', postalCode: '811 01', addressLocality: 'Bratislava' },
    }),
    '<h1>Acme</h1><div hidden>Hlavná 1, 811 01 Bratislava</div><footer>Acme · <a href="tel:+421900999888">+421 900 999 888</a></footer>',
  ),
})
afterAll(() => [good, bad, junk].forEach(s => s.server.stop(true)))

test('the JSON-LD name, phones and addresses are in the visible text of the home, contact and branch pages', async () => {
  const ctx = good.ctx()
  const found = await survey(ctx)
  const { problems, compared } = await napProblems(found!, ctx)
  expect(problems).toEqual([])
  expect(compared).toBe('3 names, 2 phones, 2 addresses from JSON-LD')
})

test('a JSON-LD phone and address the text never shows fail, before any AI', async () => {
  const outcome = await facts(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("the JSON-LD phone +421 915 080 400 (Acme Letisko) isn't in the visible text")
  expect(outcome.evidence).toContain("1 of 1 JSON-LD addresses aren't in the visible text: Acme Letisko: Ivanská cesta 5285/91")
})

test('a business that publishes e-mail and no phone is reachable; one with neither fails before any AI', async () => {
  // uteg.sk: an Organization with no telephone, e-mails in the footer
  const footer = (contact: string) =>
    html(
      ld({
        '@type': 'Organization',
        name: 'UTEG',
        email: 'hello@uteg.sk',
        address: { '@type': 'PostalAddress', streetAddress: 'Mlynské nivy 5', postalCode: '821 09', addressLocality: 'Bratislava' },
      }),
      `<main><h1>UTEG</h1></main><footer><p>UTEG</p><address>Mlynské nivy 5, 821 09 Bratislava</address>${contact}</footer>`,
    )
  const emailOnly = site({ '/': footer('<a href="mailto:hello@uteg.sk">hello@uteg.sk</a>') })
  const none = site({ '/': footer('<a href="/kontakt-form">Write to us</a>') })
  try {
    const found = await survey(emailOnly.ctx())
    expect(await napProblems(found!, emailOnly.ctx())).toMatchObject({ problems: [] })
    expect(contactProblem('UTEG · Mlynské nivy 5, 821 09 Bratislava · hello@uteg.sk')).toBeUndefined()
    const outcome = await facts(none.ctx())
    expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('no phone number or e-mail address in the visible text') })
  } finally {
    emailOnly.server.stop(true)
    none.server.stop(true)
  }
})

test('junk: a phone in JSON-LD other than the footer, and an address only in a hidden element, fail', async () => {
  const outcome = await facts(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("the JSON-LD phone +421 900 111 222 (Acme) isn't in the visible text, which shows +421 900 999 888")
  expect(outcome.evidence).toContain("1 of 1 JSON-LD addresses aren't in the visible text: Acme: Hlavná 1")
})

test('facts in the visible text the judge reads as complete pass', async () => {
  const judge = await fakeJudge({ state: 'pass', evidence: 'Name, address, phone and hours are on the home and contact pages.', quote: '+421 900 200 200' })
  try {
    const ctx = good.ctx()
    const outcome = await facts({ ...ctx, item: { ...ctx.item, dir: import.meta.dir, cost: 'model' } as typeof ctx.item })
    expect(outcome.state).toBe('pass')
  } finally {
    await judge.done()
  }
})
