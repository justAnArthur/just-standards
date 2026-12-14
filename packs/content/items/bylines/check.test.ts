import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import bylines, { articleOf, authorNames } from './check.ts'

const ld = (node: unknown) => `<script type="application/ld+json">${JSON.stringify(node)}</script>`
const post = (author: unknown) => ld({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: 'Winter tyres', author })

const good = site({
  '/': html('', '<a href="/blog/winter-tyres">Winter tyres</a><a href="/blog/summer">Summer</a><a href="/contact">Contact</a>'),
  '/blog/winter-tyres': html(
    post({ '@type': 'Person', name: 'Jana Nováková' }),
    '<article><h1>Winter tyres</h1><p>By Jana Nováková, 3 December 2026</p></article>',
  ),
  '/blog/summer': html(
    '',
    `<article><h1>Summer</h1><p class="byline">Peter Kováč</p></article>${ld({ '@graph': [{ '@type': 'Article', headline: 'Summer' }] })}`,
  ),
  '/contact': html('<meta property="og:type" content="article">', '<h1>Contact</h1>'),
})
const none = site({
  '/': html('', '<h1>Acme</h1><a href="/about">About</a>'),
  '/about': html('<meta property="og:type" content="article">', '<h1>About us</h1>'),
})
const index = site({
  '/': html(
    ld({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: { '@type': 'BlogPosting', author: { name: 'Jana' } } }] }),
    '<h1>Blog</h1>',
  ),
})
// the cheapest hack: the author only in JSON-LD and in a hidden byline
const junk = site({
  '/': html('', '<a href="/blog/a">A</a>'),
  '/blog/a': html(post('Jana Nováková'), '<article><h1>A</h1><span class="author" style="display:none">Jana Nováková</span><p>Text.</p></article>'),
})
const anonymous = site({ '/': html('', '<a href="/news/x">X</a>'), '/news/x': html(ld({ '@type': 'NewsArticle', headline: 'X' }), '<h1>X</h1><p>Text.</p>') })
const filler = 'Winter tyres grip better below seven degrees, and the rubber stays soft on cold roads. '.repeat(8)
// the author only in the site's header and footer, or a person named deep in the body: neither is a byline
const chrome = site({
  '/': html('', '<a href="/blog/a">A</a>'),
  '/blog/a': html(
    post({ '@type': 'Organization', name: 'Acme' }),
    '<header><a href="/">Acme</a></header><nav><a href="/">Acme</a></nav><article><h1>A</h1><p>Text.</p></article><footer>© 2026 Acme</footer>',
  ),
})
const body = site({
  '/': html('', '<a href="/blog/a">A</a>'),
  '/blog/a': html(post('Jana Nováková'), `<article><h1>A</h1><p>${filler}</p><p>We asked Jana Nováková about tyres.</p></article>`),
})
// a byline in the article's own header, above the headline, counts
const header = site({
  '/': html('', '<a href="/blog/a">A</a>'),
  '/blog/a': html(
    post({ '@type': 'Organization', name: 'Acme' }),
    `<header>Acme</header><article><header><span>Written by Acme</span><h1>A</h1></header><p>${filler}</p></article>`,
  ),
})
// a gallery: the byline under a long standfirst and the lead photo's caption, far from the headline, followed by its
// dateline in a <details>; and an author's contact in an <address>, which the HTML Standard gives the article's author
const gallery = site({
  '/': html('', '<a href="/gallery/a">A</a><a href="/news/b">B</a>'),
  '/gallery/a': html(
    post({ '@type': 'Person', name: 'Matt Fidler' }),
    `<main><header><h1>A</h1><p>${filler}</p><figure><img alt=""><figcaption>Photograph: Kevin Lohman</figcaption></figure><address><a rel="author" href="/profile/matt-fidler">Matt Fidler</a></address><details><summary>Thu 10 Dec 2026</summary></details></header></main>`,
  ),
  '/news/b': html(post('Jana Nováková'), `<article><h1>B</h1><p>${filler}</p><address>Jana Nováková, jana@example.com</address></article>`),
})
// the business's address, not the article's: in a footer that is a <div>, and in a <footer> inside <main> but outside the
// article; an <address> whose nearest article ancestor is none is the page's contact, not its author's (HTML 4.3.10)
const pageAddress = site({
  '/': html('', '<a href="/blog/a">A</a><a href="/blog/b">B</a>'),
  '/blog/a': html(
    post({ '@type': 'Organization', name: 'Acme' }),
    `<main><article><h1>A</h1><p>${filler}</p></article></main><div class="site-footer"><address>Acme, Main Street 1</address></div>`,
  ),
  '/blog/b': html(
    post({ '@type': 'Organization', name: 'Acme' }),
    `<main><article><h1>B</h1><p>${filler}</p></article><footer><address>Acme, Main Street 1</address></footer></main>`,
  ),
})
afterAll(() => [good, none, index, junk, anonymous, chrome, body, header, gallery, pageAddress].forEach(s => s.server.stop(true)))

describe('bylines', () => {
  test('authors as a string, a node or a list', () => {
    expect(authorNames([{ '@type': 'Person', name: 'A' }, 'B', { url: '/x' }])).toEqual(['A', 'B'])
  })

  test('articles that show their author pass; og:type article alone is no article', async () => {
    const outcome = await bylines(good.ctx())
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('2 of 4 pages are articles')
  })

  test('a site without articles, and a blog index listing posts, are not applicable', async () => {
    expect((await bylines(none.ctx())).state).toBe('na')
    expect((await articleOf(await (await fetch(`${index.url}/`)).text())).article).toBe(false)
  })

  test('an article with no author at all fails', async () => {
    const outcome = await bylines(anonymous.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/news/x is an article with no author')
  })

  test('junk: the author only in JSON-LD and a hidden byline fails', async () => {
    const outcome = await bylines(junk.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain(`names "Jana Nováková" as its author in its markup, but a visitor doesn't read it`)
  })

  test("an author seen only in the site's header and footer fails", async () => {
    const outcome = await bylines(chrome.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('names "Acme" as its author')
  })

  test('a person named only deep in the body, not in a byline, fails', async () => {
    expect((await bylines(body.ctx())).state).toBe('fail')
  })

  test("a byline in the article's own header passes", async () => {
    expect((await bylines(header.ctx())).state).toBe('pass')
  })

  test("a byline in the article's markup passes however far from the headline: rel=author, an article's <address>", async () => {
    expect((await bylines(gallery.ctx())).state).toBe('pass')
  })

  test("junk: the business's address outside the article, in a footer div or a footer inside main, is no byline", async () => {
    const outcome = await bylines(pageAddress.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('2 of 2 articles')
  })
})
