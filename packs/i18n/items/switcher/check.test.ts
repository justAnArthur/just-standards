import { afterAll, expect, test } from 'bun:test'
import { site } from 'just-standards/sdk/testing/web'
import { bilingual, monolingual } from '../../fixture.ts'
import switcherKeepsPage from './check.ts'

const good = bilingual(true)
const bad = bilingual(false)
const one = monolingual()
const page = (lang: string, head: string, body: string) => `<!doctype html><html lang="${lang}"><head>${head}</head><body>${body}</body></html>`
// languages declared on the home page only; the inner pages offer no way across
const homeOnly = site({
  '/': o => page('sk', `<link rel="alternate" hreflang="en" href="${o}/en">`, '<a href="/en">English</a><a href="/flotila">Flotila</a>'),
  '/en': page('en', '', '<h1>Car rental</h1>'),
  '/flotila': page('sk', '', '<h1>Flotila</h1>'),
})
afterAll(() => [good, bad, one, homeOnly].forEach(s => s.server.stop(true)))

test('a switcher that links the same page passes; going home is fine where the page has no counterpart', async () => {
  const outcome = await switcherKeepsPage(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('the switcher keeps the page on 3 of 3 inner pages')
})

test("a switcher that goes to the other language's home fails, naming the page's alternate", async () => {
  const outcome = await switcherKeepsPage(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/flotila: the en link goes to /en, not to /en/fleet, its hreflang en')
  expect(outcome.evidence).toContain('/en/fleet: the sk link goes to /, not to /flotila, its hreflang sk')
  expect(outcome.evidence).not.toContain('/blog/novinka')
})

test('junk: no switcher links on any inner page fails', async () => {
  expect(await switcherKeepsPage(homeOnly.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('has language switcher links in its HTML as served'),
  })
})

test('a single-language site is not applicable', async () => {
  expect((await switcherKeepsPage(one.ctx())).state).toBe('na')
})
