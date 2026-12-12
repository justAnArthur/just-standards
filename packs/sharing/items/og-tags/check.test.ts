import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'
import ogTags from './check.ts'

const item = { ...Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())), dir: import.meta.dir } as LoadedItem

interface Card {
  title: string
  description?: string
  url?: string
  image?: string
  card?: string
  siteName?: string
  locale?: string
  type?: string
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
      meta('og:type', card.type ?? (path === '/' ? 'website' : 'article')),
      meta('og:site_name', full.siteName),
      meta('og:locale', 'locale' in card ? card.locale : 'en_GB'),
      meta('og:image', full.image),
      meta('twitter:card', full.card, 'name'),
    ].join(''),
  )
}

const good = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'Vans for every move' }) })
const placeholder = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'x', description: 'x' }) })
const siteName = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'Acme Rentals' }) })
// what a well-built small site has: short page names, the site name as the home page's title, no locale, a small X card
const legit = site({
  '/': page('/', { title: 'Acme Rentals', locale: undefined, card: 'summary' }),
  '/contact': page('/contact', { title: 'Contact', locale: undefined, card: 'summary' }),
  '/pricing': page('/pricing', { title: 'Pricing', locale: undefined, card: 'summary' }),
  '/kontakt': page('/kontakt', { title: 'Kontakt', locale: undefined, card: 'summary' }),
  // no description (optional: the platform takes the page's), and Facebook's namespaced product type
  '/shirt': page('/shirt', { title: 'Linen shirt', description: undefined, type: 'product.item' }),
})
const copied = site({
  '/': page('/', { title: 'Acme: car and van hire' }),
  '/vans': o => page('/vans', { title: 'Acme: car and van hire', url: `${o}/` })(o),
})
afterAll(() => [good, placeholder, siteName, copied, legit].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => ogTags({ ...s.ctx(), item })

test('a full card naming each page passes', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: any non-empty string ("x") fails', async () => {
  const outcome = await check(placeholder)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/vans: og:title "x" has 1 letters or digits, under 3')
})

test("junk: an inner page's og:title that is the site name fails", async () => {
  expect((await check(siteName)).evidence).toContain('/vans: og:title "Acme Rentals" is the site name (og:site_name)')
})

test('short page names, the site name on the home page, no locale and a small X card pass, the last two reported', async () => {
  const outcome = await check(legit)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('to improve: no og:locale')
  expect(outcome.evidence).toContain('twitter:card "summary", not summary_large_image')
  expect(outcome.evidence).toContain('no og:description (/shirt)')
})

test('junk: an og:type that is neither a global type nor namespaced fails', async () => {
  const made = site({ '/': page('/', { title: 'Acme: car and van hire' }), '/vans': page('/vans', { title: 'Vans for every move', type: 'page' }) })
  const outcome = await check(made)
  made.server.stop(true)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('og:type')
})

test("junk: the home page's card copied to an inner page fails by its og:url, its title reported", async () => {
  const outcome = await check(copied)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`/vans: og:url is ${copied.url}/, not this page (${copied.url}/vans)`)
  expect(outcome.evidence).toContain("the home page's og:title (/vans)")
})

test('a page with no Open Graph at all is no finding here: platforms fall back to its title and URL, reported', async () => {
  const bare = site({ '/': html('<title>Acme</title>'), '/vans': html('<title>Vans</title>') })
  const outcome = await check(bare)
  bare.server.stop(true)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('no og:title (/, /vans)')
  expect(outcome.evidence).toContain('no og:type (/, /vans)')
})
