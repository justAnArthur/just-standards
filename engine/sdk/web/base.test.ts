// A page's `<base href>` decides where its relative URLs lead, for everything that resolves them.
import { describe, expect, test } from 'bun:test'
import { crawl, documentBase, outOfIndex, type Page } from '../../core/checks/index.ts'
import { expectOne } from '../../core/checks/kinds/http.ts'
import { alias } from '../../core/checks/expect.ts'
import { fieldsOf } from '../../core/checks/kinds/ai.ts'
import { html, site } from '../testing/web.ts'
import { linksOf } from './links.ts'
import { alternatesOf, localesOf } from './locales.ts'
import { imagesOf } from './site.ts'

const PAGE = 'https://acme.example/services/glass'
const bases = [
  { name: 'an absolute base', head: '<base href="https://acme.example/">', at: 'https://acme.example/' },
  { name: 'a relative base, against the page', head: '<base href="../shop/">', at: 'https://acme.example/shop/' },
  { name: 'no base', head: '', at: 'https://acme.example/services/' },
]

describe.each(bases)('$name', ({ head, at }) => {
  const page = (body: string, more = '') => html(head + more, body)
  test('links, images, alternates, the language switcher and the AI judge read the URL a browser requests', async () => {
    expect(await linksOf(page('<a href="contact">Contact</a><a href="/root">Root</a>'), PAGE)).toEqual([
      { href: `${at}contact`, text: 'contact' },
      { href: 'https://acme.example/root', text: 'root' },
    ])
    expect((await imagesOf(page('<img src="img/a.png"><picture><source srcset="b.avif 1x"></picture>'), PAGE)).map(image => image.src)).toEqual([
      `${at}img/a.png`,
      `${at}b.avif`,
    ])
    expect(await alternatesOf(page('', '<link rel="alternate" hreflang="de" href="de">'), PAGE)).toEqual([{ code: 'de', href: `${at}de` }])
    const locales = await localesOf(PAGE, page('<a href="sk" hreflang="sk">Slovensky</a>'), 'https://acme.example/')
    expect(locales.map(({ code, home }) => [code, home])).toEqual([
      ['en', PAGE],
      ['sk', `${at}sk`],
    ])
    expect((await fieldsOf(page('<p>Hi</p><a href="contact">Contact</a>'), PAGE)).links).toEqual([`Contact → ${at}contact`])
  })
  test('a canonical is the page it names, resolved', async () => {
    const own = new URL('/services/glass', PAGE).href
    const asked = async (href: string) => {
      const body = page('', `<link rel="canonical" href="${href}">`)
      const indexed = !(await outOfIndex({ final: PAGE, html: body, headers: new Headers() } as Page))
      const failure = await expectOne({ select: 'link[rel="canonical"]', attr: 'href', self: true } as never, new Response(), body, PAGE)
      return { indexed, self: failure === undefined }
    }
    const relative = new URL('glass', at).href === own
    expect(await asked('glass')).toEqual({ indexed: relative, self: relative })
    expect(await asked('/services/glass')).toEqual({ indexed: true, self: true })
  })
})

test('documentBase follows the HTML standard', () => {
  const base = (head: string) => documentBase(html(head), PAGE)
  expect(base('')).toBe(PAGE)
  // the first with an href wins, whatever comes after
  expect(base('<base target="_blank"><BASE HREF=/a/><base href="/b/">')).toBe('https://acme.example/a/')
  expect(base('<base href="https://cdn.example/?a=1&amp;b=2">')).toBe('https://cdn.example/?a=1&b=2')
  expect(base('<base href="//cdn.example/x/">')).toBe('https://cdn.example/x/')
  // an unusable first one leaves the page's URL; a second isn't tried
  for (const href of ['http://[bad', 'data:text/html,x', 'javascript:0', '']) expect(base(`<base href="${href}"><base href="/b/">`)).toBe(PAGE)
  // no element of the document
  for (const inert of [
    '<!-- <base href="/x/"> -->',
    '<script>"<base href=/x/>"</script>',
    '<template><base href="/x/"></template>',
    '<svg><base href="/x/"/></svg>',
  ])
    expect(base(`${inert}<base href="/a/">`)).toBe('https://acme.example/a/')
})

const pages = {
  '/about': html('', 'About'),
  '/shop/about': html('', 'Shop'),
  '/services/about': html('', 'Services'),
}
const crawled = async (head: (origin: string) => string) => {
  const glass = (origin: string) => html(head(origin), '<a href="about">About</a>')
  const web = site({ '/': html('', '<a href="/services/glass">Glass</a>'), '/services/glass': glass, ...pages }, ['/'])
  try {
    return (await crawl(web.url)).map(page => page.url.replace(web.url, ''))
  } finally {
    web.server.stop(true)
  }
}

test('the crawl follows the links a browser would', async () => {
  expect(await crawled(origin => `<base href="${origin}/">`)).toEqual(['/', '/services/glass', '/about'])
  expect(await crawled(() => '<base href="../shop/">')).toEqual(['/', '/services/glass', '/shop/about'])
  expect(await crawled(() => '')).toEqual(['/', '/services/glass', '/services/about'])
})

test('on a preview, a base naming production is the preview', async () => {
  const unalias = alias('https://acme.example', 'https://preview.example')
  try {
    const page = html('<base href="https://www.acme.example/">', '<a href="contact">Contact</a>')
    expect(await linksOf(page, 'https://preview.example/services/glass')).toEqual([{ href: 'https://preview.example/contact', text: 'contact' }])
    expect(documentBase(html('<base href="http://acme.example/shop/">'), 'https://preview.example/')).toBe('https://preview.example/shop/')
    expect(documentBase(html('<base href="https://cdn.example/">'), 'https://preview.example/')).toBe('https://cdn.example/')
    expect(documentBase(html('<base href="http://cdn.example/">'), 'https://preview.example/')).toBe('http://cdn.example/')
  } finally {
    unalias()
  }
})
