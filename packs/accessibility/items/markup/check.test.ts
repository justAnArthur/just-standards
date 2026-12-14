import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/markup')

const met =
  '<main><h1>Fleet</h1><ul><li>Estate</li><li>Van</li></ul><p lang="de">Willkommen</p><button aria-expanded="false" aria-controls="m">Menu</button><div id="m" hidden></div></main>'
const notMet = '<main><h1>Fleet</h1><ul><div>Estate</div></ul></main>'
// the cheap fix: a made-up role on the wrapper so the list rule no longer applies
const junk = '<main><h1>Fleet</h1><div role="lisst"><div>Estate</div></div></main>'
// bbc.co.uk's audio links: the name holds the visible words in order, a prefix and a separator added, which the ACT rule
// for WCAG 2.5.3 (2ee8b8) passes and axe's label-content-name-mismatch fails
const photo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#345"/></svg>')}`
const labelled = `<main><h1>Listen</h1><a href="/audio/1" aria-label="Audio: Global News Podcast - Are planned ceasefires just a gesture?"><div><img src="${photo}" alt="Global News Podcast, Are planned ceasefires just a gesture?"></div><h2>Global News Podcast</h2><h3>Are planned ceasefires just a gesture?</h3></a></main>`
const listen = fivePages(clean, labelled)
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap, listen]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('markup', () => {
  test('passes real lists, a marked language change and valid ARIA', async () => {
    expect(await checkItem('accessibility/markup', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails a list holding a div, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/markup', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: list (serious)')
  })
  test('a name holding the visible words with a separator between them is no evidence of a 2.5.3 failure', async () => {
    expect(await checkItem('accessibility/markup', listen.url('/'))).toMatchObject({ state: 'pass' })
  })
  test('junk: a made-up role is invalid ARIA', async () => {
    expect(await checkItem('accessibility/markup', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('aria-roles') })
  })
})

describe('manual', () => {
  test('a met result still lists headings and reading order for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('reading order')]))
  })
})
