import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import linkText from './check.ts'

const good = site({
  '/': html(
    '<title>Acme</title>',
    `<nav><a href="/fleet">Our fleet</a><a href="/prices"><img src="p.png" alt="Price list"></a><a href="/vans" aria-label="Read more about our vans">Read more</a></nav>
     <a href="https://instagram.com/acme"><svg><title>Instagram</title></svg></a><a href="#main">Skip</a>`,
  ),
  '/fleet': html('<title>Fleet</title>', '<a href="/">Acme home</a><a href="/kontakt" title="Kontakt a otváracie hodiny"></a>'),
})
// the cheapest hacks: cards that all say "Read more", and icon links with nothing to read
const generic = site({
  '/': html(
    '<title>Acme</title>',
    '<a href="/vans">Read more</a><a href="/cars">Čítať viac »</a><a href="/fleet"><svg></svg></a><a href="/fleet"><img src="x.png" alt=""></a>',
  ),
})
const external = site({ '/': html('<title>Acme</title>', '<a href="https://instagram.com/acme"><svg></svg></a>') })
afterAll(() => [good, generic, external].forEach(s => s.server.stop(true)))

test('links with their own text, an image alt, a title or a descriptive label pass', async () => {
  const outcome = await linkText(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('every internal link says where it leads')
})

test('junk: "Read more", "Čítať viac" and links with nothing to read fail', async () => {
  const outcome = await linkText(generic.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: links with no text to /fleet')
  expect(outcome.evidence).toContain('"Read more" → /vans')
  expect(outcome.evidence).toContain('"Čítať viac »" → /cars')
})

test('a page that links only to other sites has no internal link to judge', async () => {
  expect((await linkText(external.ctx())).state).toBe('na')
})

test('a bare #fragment stays out with a <base> too: a menu or a skip link, though a browser would leave the page', async () => {
  const based = site({ '/': html('<base href="/shop/">', '<a href="#menu"></a><a href="cars"></a>') }, ['/'])
  try {
    const { evidence } = await linkText(based.ctx())
    expect(evidence).toContain('links with no text to /shop/cars (1 internal links')
  } finally {
    based.server.stop(true)
  }
})
