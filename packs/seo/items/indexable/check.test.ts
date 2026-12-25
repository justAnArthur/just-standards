import { afterAll, expect, test } from 'bun:test'
import { checker } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'
import indexable from './check.ts'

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
// a login page linked from the home page but not in the sitemap, kept out of search on purpose; Googlebot refused, as a
// firewall refuses a crawler's user agent from an address that isn't the crawler's
const purposeful = site(
  {
    '/': (_, request) =>
      isGooglebot(request) ? new Response('forbidden', { status: 403 }) : page('Acme', '').replace('</body>', '<a href="/login">Log in</a></body>'),
    '/vans': page('Vans'),
    '/login': page('Log in', '<meta name="robots" content="noindex, nofollow">'),
  },
  ['/', '/vans'],
)
afterAll(() => [good, twoTags, cloaked, staging, purposeful].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => indexable(s.ctx())

test('pages without noindex, the same for crawlers, pass', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: an "index" tag beside a "noindex" one fails', async () => {
  expect(await check(twoTags)).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('/vans: <meta name="robots" content="noindex">'),
    pages: [new URL('/vans', twoTags.url).href],
  })
})

test('junk: noindex served to Googlebot only fails', async () => {
  const outcome = await check(cloaked)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/vans: <meta name="robots" content="noindex"> for Googlebot alone')
})

test('noindex in any case, and x-robots-tag none, fail', async () => {
  const outcome = await check(staging)
  expect(outcome.evidence).toContain('/staging: <meta name="robots" content="NOINDEX, follow">')
  expect(outcome.evidence).toContain('/header: X-Robots-Tag: none')
})

test('a noindex page reached by links alone is no page to judge, and a refusal to Googlebot leaves it to a person', async () => {
  const outcome = await check(purposeful)
  expect(outcome.state).toBe('manual')
  expect(outcome.evidence).toContain('URL Inspection')
  expect(outcome.evidence).toContain('2 of 2 pages are the home page or in the sitemap')
  expect(outcome.evidence).toContain("1 refused to the checker's address (not judged)")
})

test('max-image-preview:none and max-video-preview:none are no noindex; a header naming a bot still counts', async () => {
  const previews = site({
    '/': page('Acme', '<meta name="robots" content="index, follow, max-image-preview:none, max-video-preview: none">'),
    '/vans': () => new Response(page('Vans'), { headers: { 'content-type': 'text/html', 'x-robots-tag': 'max-image-preview:none, googlebot: noindex' } }),
  })
  const outcome = await check(previews)
  previews.server.stop(true)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).not.toContain('/: ')
  expect(outcome.evidence).toContain('/vans: X-Robots-Tag: max-image-preview:none, googlebot: noindex')
})

test('the second look, as Googlebot, is asked under the checker’s name', async () => {
  const sent: string[] = []
  const named = site({
    '/': (_, request) => {
      sent.push(request.headers.get('user-agent') ?? '')
      return page('Acme')
    },
  })
  try {
    await check(named)
    const asBot = sent.filter(name => name.includes('Googlebot'))
    expect(asBot.length).toBeGreaterThan(0)
    for (const name of asBot) expect(name).toEndWith(checker())
  } finally {
    named.server.stop(true)
  }
})
