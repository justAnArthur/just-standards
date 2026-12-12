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
afterAll(() => [good, none, index, junk, anonymous, chrome, body, header].forEach(s => s.server.stop(true)))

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
})
