import { afterAll, expect, test } from 'bun:test'
import { CONTEXT, html, kept, ld, site, withContext } from 'just-standards/sdk/testing/places'
import { fakeJudge } from '../../judge.ts'
import hoursCurrent, { pagesFor, staleNotices } from './check.ts'

// What the AI reads is tested here; its verdict is a stand-in judge's (judge.ts).
const good = kept()
const notices = site({
  '/': html('', '<a href="/kontakt">Kontakt</a><a href="/aktuality/vianocne-otvaracie-hodiny">Vianočné otváracie hodiny</a><a href="/blog/ako-na-to">Blog</a>'),
  '/kontakt': html('', 'Kontakt'),
  '/aktuality/vianocne-otvaracie-hodiny': html('', 'Cez Vianoce 24.–26. 12. 2025 zatvorené'),
})
afterAll(() => [good, notices].forEach(s => s.server.stop(true)))

test('reads the home page, the contact page and the branch pages', async () => {
  expect(await pagesFor(await withContext(good.ctx(), CONTEXT))).toEqual([
    `${good.url}/`,
    `${good.url}/kontakt`,
    `${good.url}/pobocky/letisko`,
    `${good.url}/pobocky/mesto`,
  ])
})

test('and the notices about hours the home page links', async () => {
  expect(await pagesFor(notices.ctx())).toEqual([`${notices.url}/`, `${notices.url}/kontakt`, `${notices.url}/aktuality/vianocne-otvaracie-hodiny`])
})

test('junk: a Christmas closure from last year, in the text and in the JSON-LD, fails before any AI reads it', async () => {
  const stale = site({
    '/': html(
      ld({
        '@type': 'AutoRental',
        name: 'Acme',
        specialOpeningHoursSpecification: {
          '@type': 'OpeningHoursSpecification',
          validFrom: '2025-12-24',
          validThrough: '2025-12-26',
          opens: '00:00',
          closes: '00:00',
        },
      }),
      '<p>Cez Vianoce 24. 12. 2025 – 26. 12. 2025 zatvorené.</p><p>Pondelok – Piatok 08:00 – 18:00</p>',
    ),
  })
  const outcome = await hoursCurrent(stale.ctx())
  stale.server.stop(true)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('"Cez Vianoce 24. 12. 2025 – 26. 12. 2025 zatvorené."')
  expect(outcome.evidence).toContain('specialOpeningHoursSpecification valid through 2025-12-26')
})

test('a notice for dates to come is no stale notice', async () => {
  expect(await staleNotices('<p>Cez Vianoce 24. 12. 2099 zatvorené.</p>', '2026-12-06')).toEqual([])
})

test('current hours the judge reads as current pass', async () => {
  const judge = await fakeJudge({ state: 'pass', evidence: 'The branch pages list regular hours and no notice.', quote: 'Pondelok – Piatok' })
  try {
    const ctx = await withContext(good.ctx(), CONTEXT)
    const outcome = await hoursCurrent({ ...ctx, item: { ...ctx.item, dir: import.meta.dir, cost: 'model' } as typeof ctx.item })
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('(read /, /kontakt, /pobocky/letisko, /pobocky/mesto)')
  } finally {
    await judge.done()
  }
})
