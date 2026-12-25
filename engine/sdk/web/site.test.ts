import { afterAll, describe, expect, test } from 'bun:test'
import { linksOf, reachable } from './links.ts'
import { htmlPages } from './seo.ts'
import { npmLatest } from '../code/npm.ts'
import { anchorsOf, decoded, homePage, imagesOf, isHome, pool, short, some, srcsetUrls, tail } from './site.ts'
import { html, site } from '../testing/web.ts'

const web = site({
  '/': html('<title>Home</title>'),
  '/blocked': () => new Response('slow down', { status: 429 }),
  '/broken': () => new Response('oops', { status: 500 }),
  '/faq': html(''),
})
afterAll(() => web.server.stop(true))

describe('homePage', () => {
  test('the response when it answers 200, its body unread', async () => {
    const page = await homePage(web.ctx())
    expect(page).toBeInstanceOf(Response)
    expect(await (page as Response).text()).toContain('<title>Home</title>')
  })
  test('an error for another status, the firewall, no answer or no url', async () => {
    expect(await homePage(web.ctx('/broken'))).toEqual({ state: 'error', reason: 'unavailable', evidence: `${web.url}/broken answered 500` })
    expect(await homePage(web.ctx('/blocked'))).toEqual({
      state: 'error',
      reason: 'refused',
      evidence: 'the host answered 429 (rate limited) instead of the page',
    })
    expect((await homePage({ asset: { id: 'x', kind: 'website', url: 'http://localhost:1' } })) as object).toMatchObject({
      state: 'error',
      reason: 'unavailable',
    })
    expect(await homePage({ asset: { id: 'x', kind: 'website' } })).toEqual({ state: 'error', reason: 'prerequisite', evidence: 'asset x has no url' })
  })
})

test('reachable keeps the distinct URLs that answer 200, in order', async () => {
  expect(await reachable([`${web.url}/faq`, undefined, `${web.url}/broken`, `${web.url}/faq`, `${web.url}/`])).toEqual([`${web.url}/faq`, `${web.url}/`])
})

describe('isHome', () => {
  test('the root, with or without www, and a language root', () => {
    expect(isHome('https://www.avis.sk/', 'https://www.avis.sk')).toBe(true)
    expect(isHome('https://avis.sk', 'https://www.avis.sk/')).toBe(true)
    expect(isHome('https://avis.sk/en/', 'https://www.avis.sk')).toBe(true)
    expect(isHome('https://avis.sk/en-gb', 'https://www.avis.sk')).toBe(true)
    expect(isHome('https://avis.sk/zh-hant', 'https://www.avis.sk')).toBe(true)
  })
  test('not another page, host or scheme; under a subpath, its own root', () => {
    expect(isHome('https://avis.sk/kontakt', 'https://www.avis.sk')).toBe(false)
    expect(isHome('https://avis.fo/', 'https://www.avis.sk')).toBe(false)
    expect(isHome('mailto:a@avis.sk', 'https://www.avis.sk')).toBe(false)
    expect(isHome('https://me.github.io/', 'https://me.github.io/modo/ui/')).toBe(false)
    expect(isHome('https://me.github.io/modo/ui', 'https://me.github.io/modo/ui/')).toBe(true)
    expect(isHome('https://me.github.io/modo/ui/de/', 'https://me.github.io/modo/ui/')).toBe(true)
  })
})

describe('links', () => {
  const page =
    '<a href="/a?x=1&amp;y=2" title="First">One &amp; <b>only</b></a><a href="tel:+421 900">call</a><a href="#top">up</a>' +
    '<footer><a href="mailto:a@b.sk" aria-label="Mail"><img alt="envelope"></a></footer><a href="http://[bad">x</a>'
  test('anchorsOf: every href as written, its text, and whether it sits in the footer', async () => {
    expect(await anchorsOf(page)).toEqual([
      { href: '/a?x=1&y=2', text: 'First One & only', inFooter: false },
      { href: 'tel:+421 900', text: 'call', inFooter: false },
      { href: '#top', text: 'up', inFooter: false },
      { href: 'mailto:a@b.sk', text: 'Mail envelope', inFooter: true },
      { href: 'http://[bad', text: 'x', inFooter: false },
    ])
  })
  test('linksOf: the http(s) ones, resolved, without fragments, text lowercased', async () => {
    expect(await linksOf(page, 'https://a.example/x/')).toEqual([
      { href: 'https://a.example/a?x=1&y=2', text: 'first one & only' },
      { href: 'https://a.example/x/', text: 'up' },
    ])
  })
})

test('imagesOf: img (src, data-src, srcset) and picture sources, with the link they sit in', async () => {
  const images = await imagesOf(
    '<img src="/a.png" alt="A"><img data-src="lazy.png"><img srcset=" /b.png 1x, /b2.png 2x"><img src="data:x">' +
      '<picture><source srcset="/c.avif 640w"><img src="/c.png"></picture><a href="/" title="Home"><img src="/logo.svg#x"></a><img>',
    'https://a.example/x/',
  )
  expect(images.map(image => [image.tag, image.written, image.src])).toEqual([
    ['img', '/a.png', 'https://a.example/a.png'],
    ['img', 'lazy.png', 'https://a.example/x/lazy.png'],
    ['img', '/b.png', 'https://a.example/b.png'],
    ['img', 'data:x', undefined],
    ['source', '/c.avif', 'https://a.example/c.avif'],
    ['img', '/c.png', 'https://a.example/c.png'],
    ['img', '/logo.svg#x', 'https://a.example/logo.svg'],
    ['img', '', undefined],
  ])
  expect(images[0]?.attrs.alt).toBe('A')
  const linked = images[6]
  expect(linked?.link).toMatchObject({ named: true, text: '' })
  expect(linked?.link?.images).toEqual([linked!])
  expect(images[0]?.link).toBeUndefined()
})

test('pool runs at most `limit` at a time and keeps the order', async () => {
  let running = 0
  let most = 0
  const results = await pool([5, 1, 3, 2], 2, async n => {
    most = Math.max(most, ++running)
    await Bun.sleep(n)
    running--
    return n * 10
  })
  expect(results).toEqual([50, 10, 30, 20])
  expect(most).toBe(2)
})

test('evidence: some, short, tail and decoded', () => {
  expect(some(['a', 'b', 'c'], 2)).toBe('a; b; and 1 more')
  expect(some(['a', 'b'])).toBe('a; b')
  expect(short('abcdef', 4)).toBe('abc…')
  expect(short('abc', 4)).toBe('abc')
  expect(tail('/a/b/c/d', 4)).toBe('…c/d')
  expect(decoded('%C5%BEiv%C3%A9')).toBe('živé')
  expect(decoded('100%')).toBe('100%')
})

describe('npmLatest', () => {
  let answers = 0
  const registry = Bun.serve({
    port: 0,
    fetch(request) {
      answers++
      return new URL(request.url).pathname === '/sdk-test-pkg/latest' ? Response.json({ version: '2.1.0' }) : new Response('no', { status: 404 })
    },
  })
  afterAll(() => {
    registry.stop(true)
    delete process.env.STANDARDS_NPM_REGISTRY
  })
  test('reads the latest version once per process, and asks again after a failure', async () => {
    process.env.STANDARDS_NPM_REGISTRY = `http://localhost:${registry.port}`
    expect(await npmLatest('sdk-test-pkg')).toBe('2.1.0')
    expect(await npmLatest('sdk-test-pkg')).toBe('2.1.0')
    expect(answers).toBe(1)
    await expect(npmLatest('sdk-test-missing')).rejects.toThrow("npm's registry has no such package")
    await expect(npmLatest('sdk-test-missing')).rejects.toThrow()
    expect(answers).toBe(3)
  })
})

test('a link that is itself a footer element closes the footer count', async () => {
  const anchors = await anchorsOf('<footer><a class="footer-link" href="/a">A</a></footer><main><a href="/b">B</a></main>')
  expect(anchors.map(anchor => [anchor.href, anchor.inFooter])).toEqual([
    ['/a', true],
    ['/b', false],
  ])
})

test('srcsetUrls parses as the HTML standard does: no space after a comma, commas inside a URL, descriptors skipped', () => {
  expect(srcsetUrls('https://i.test/a-150.jpg 150w,https://i.test/a-300.jpg 300w')).toEqual(['https://i.test/a-150.jpg', 'https://i.test/a-300.jpg'])
  expect(srcsetUrls('/upload/w_100,h_100/a.jpg 1x, /upload/w_200,h_200/a.jpg 2x')).toEqual(['/upload/w_100,h_100/a.jpg', '/upload/w_200,h_200/a.jpg'])
  // a URL ending in a comma ends its candidate; without a space after it, the comma is part of the URL
  expect(srcsetUrls('a.jpg, b.jpg 2x')).toEqual(['a.jpg', 'b.jpg'])
  expect(srcsetUrls('a.jpg,b.jpg 2x')).toEqual(['a.jpg,b.jpg'])
  expect(srcsetUrls('  ')).toEqual([])
  // the first `)` ends a parenthesis, they don't nest: after `((x)` the comma ends the candidate, so `b.jpg` is one
  expect(srcsetUrls('a.jpg ((x) 2x, b.jpg 1x')).toEqual(['a.jpg', 'b.jpg'])
})

test('imagesOf keeps a Cloudinary srcset URL whole: its commas are part of the URL', async () => {
  const images = await imagesOf('<img srcset="https://res.test/upload/w_100,h_100/a.jpg 1x, https://res.test/upload/w_200,h_200/a.jpg 2x">', 'https://a.test/')
  expect(images[0]?.src).toBe('https://res.test/upload/w_100,h_100/a.jpg')
})

test("htmlPages that read no HTML page is couldn't measure, never an empty list", async () => {
  const json = site({ '/': () => Response.json({ ok: true }) })
  try {
    expect(await htmlPages(json.ctx())).toMatchObject({ state: 'error', reason: 'unavailable', evidence: expect.stringContaining('no HTML page to read') })
  } finally {
    json.server.stop(true)
  }
})
