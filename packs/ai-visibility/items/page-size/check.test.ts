import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import pageSize, { MAX_HTML, MAX_TEXT, sizeProblem } from './check.ts'

const page = (body: string) => html('<title>Acme</title>', `<h1>Acme</h1>${body}`)
const good = site({ '/': page('<p>Cars for hire.</p>'), '/terms': page(`<p>${'word '.repeat(15_000)}</p>`) })
const long = site({ '/': page('<p>Cars for hire.</p>'), '/archive': page(`<p>${'word '.repeat(21_000)}</p>`) })
// the text cut into a script, or the HTML padded: short to read, too heavy to load whole
const heavy = site({ '/': page(`<p>Cars for hire.</p><script type="application/json">"${'x'.repeat(MAX_HTML)}"</script>`) })
afterAll(() => [good, long, heavy].forEach(({ server }) => server.stop(true)))

test('pages an agent reads whole are met, a long one included', async () => {
  expect(await pageSize(good.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('/terms') })
})
test('junk: one endless page behind a short home page, and HTML padded with data, are not met', async () => {
  expect(await pageSize(long.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/archive') })
  expect(await pageSize(heavy.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('MB') })
})
test('the limits themselves are met', () => {
  expect(sizeProblem(MAX_HTML, MAX_TEXT)).toBeUndefined()
  expect(sizeProblem(MAX_HTML + 1, 0)).toBeDefined()
  expect(sizeProblem(0, MAX_TEXT + 1)).toBeDefined()
})
