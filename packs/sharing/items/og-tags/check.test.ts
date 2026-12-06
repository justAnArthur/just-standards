import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem

interface Card {
  title: string
  description?: string
  url?: string
  image?: string
  card?: string
  siteName?: string
}
const meta = (key: string, value: string | undefined, attr = 'property') => (value === undefined ? '' : `<meta ${attr}="${key}" content="${value}">`)
/** A page at `path` with a full card, `card` overriding any tag (undefined leaves it out). */
const page = (path: string, card: Card) => (o: string) => {
  const full = {
    description: `${card.title}: what this page offers, in a sentence or two.`,
    url: `${o}${path}`,
    image: `${o}/og${path}.png`,
    card: 'summary_large_image',
    siteName: 'Acme Rentals',
    ...card,
  }
  return html(
    [
      meta('og:title', full.title),
      meta('og:description', full.description),
      meta('og:url', full.url),
      meta('og:type', path === '/' ? 'website' : 'article'),
      meta('og:site_name', full.siteName),
      meta('og:locale', 'en_GB'),
      meta('og:image', full.image),
      meta('twitter:card', full.card, 'name'),
    ].join(''),
  )
}

const good = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'Vans for every move' }) })
const placeholder = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'x', description: 'x' }) })
const siteName = site({ '/': page('/', { title: 'Acme Rentals' }), '/vans': page('/vans', { title: 'Vans for every move' }) })
const copied = site({
  '/': page('/', { title: 'Acme: car and van hire' }),
  '/vans': o => page('/vans', { title: 'Acme: car and van hire', url: `${o}/` })(o),
})
const noImage = site({
  '/': page('/', { title: 'Acme: car and van hire', image: undefined }),
  '/vans': page('/vans', { title: 'Vans for every move', image: undefined }),
})
const smallCard = site({ '/': page('/', { title: 'Acme: car and van hire', card: 'summary' }) })
afterAll(() => [good, placeholder, siteName, copied, noImage, smallCard].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('a full card naming each page passes', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: any non-empty string ("x") fails', async () => {
  const outcome = await check(placeholder)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/vans: meta[property="og:title"] @content has length 1, under 10')
  expect(outcome.evidence).toContain('/vans: meta[property="og:description"] @content has length 1, under 30')
})

test('junk: og:title that is the site name fails', async () => {
  expect((await check(siteName)).evidence).toContain('/: meta[property="og:title"] @content "Acme Rentals" is a copy of meta[property="og:site_name"] @content')
})

test("junk: the home page's card copied to an inner page fails: its og:url and its title", async () => {
  const outcome = await check(copied)
  expect(outcome.evidence).toContain('/vans: meta[property="og:url"] @content is')
  expect(outcome.evidence).toContain('not the page itself')
  expect(outcome.evidence).toContain('meta[property="og:title"] "Acme: car and van hire" on both / and /vans')
})

test('junk: summary_large_image with no image for it fails', async () => {
  expect((await check(noImage)).evidence).toContain('meta[property="og:image"], meta[name="twitter:image"] not found')
})

test('a small summary card fails', async () => {
  expect((await check(smallCard)).evidence).toContain('meta[name="twitter:card"] @content is "summary", expected "summary_large_image"')
})
