import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem
const page = (title: string, extra = '') =>
  html(`<title>${title}</title>${extra}`, `<h1>${title}</h1><p>Cars and vans for hire at the airport and in the city.</p>`)
const isGooglebot = (request: Request) => /Googlebot/.test(request.headers.get('user-agent') ?? '')

const good = site({ '/': page('Acme', '<meta name="robots" content="index, follow">'), '/vans': page('Vans') })
const twoTags = site({ '/': page('Acme'), '/vans': page('Vans', '<meta name="robots" content="index, follow"><meta name="robots" content="noindex">') })
const cloaked = site({
  '/': page('Acme'),
  // a browser (and so the checker) gets a clean page; Googlebot gets the staging noindex
  '/vans': (_, request) => page('Vans', isGooglebot(request) ? '<meta name="robots" content="noindex">' : ''),
})
const staging = site({
  '/': page('Acme'),
  '/staging': page('Staging', '<meta name="ROBOTS" content="NOINDEX, follow">'),
  '/header': () => new Response(page('Hidden by a header'), { headers: { 'content-type': 'text/html', 'x-robots-tag': 'none' } }),
})
afterAll(() => [good, twoTags, cloaked, staging].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('pages without noindex, the same for crawlers, pass', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: an "index" tag beside a "noindex" one fails', async () => {
  expect(await check(twoTags)).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/vans: meta[name="robots" i] @content matches') })
})

test('junk: noindex served to Googlebot only fails', async () => {
  const outcome = await check(cloaked)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('tells googlebot "noindex" in its robots directives, a browser "nothing"')
})

test('noindex in any case, and x-robots-tag none, fail', async () => {
  const outcome = await check(staging)
  expect(outcome.evidence).toContain('/staging: meta[name="robots" i] @content matches')
  expect(outcome.evidence).toContain('/header: header x-robots-tag matches')
})
