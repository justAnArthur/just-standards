// The strict matchers: every element, trimmed values, real bytes, page text, JSON-LD, crawlers, and a crawl past the sitemap.
import { afterAll, describe, expect, test } from 'bun:test'
import { runCheck } from './kinds/index.ts'
import { assertValue } from './expect.ts'
import { mp4Info, sniff, visibleText } from './web/index.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../workspace/index.ts'

const box = (type: string, ...parts: Uint8Array[]) => {
  const length = 8 + parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(length)
  new DataView(out.buffer).setUint32(0, length)
  out.set(new TextEncoder().encode(type), 4)
  let at = 8
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
const u32 = (...values: number[]) => {
  const out = new Uint8Array(values.length * 4)
  values.forEach((value, i) => new DataView(out.buffer).setUint32(i * 4, value))
  return out
}
/** A minimal MP4: ftyp, then moov with mvhd (timescale 1000), a tkhd of `width`×`height` and an stsd naming `codec`. */
function mp4(seconds: number, codec = 'avc1', width = 1280, height = 720) {
  const mvhd = box('mvhd', u32(0, 0, 0, 1000, seconds * 1000), new Uint8Array(80))
  const tkhd = box('tkhd', new Uint8Array(76), u32(width * 65536, height * 65536))
  const entry = box(codec, new Uint8Array(70))
  const stsd = box('stsd', u32(0, 1), entry)
  const trak = box('trak', tkhd, box('mdia', box('minf', box('stbl', stsd))))
  return new Uint8Array([...box('ftyp', new TextEncoder().encode('isom'), u32(0)), ...box('moov', mvhd, trak)])
}
const png = (width: number, height: number, padding = 0) => {
  const out = new Uint8Array(33 + padding)
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  new DataView(out.buffer).setUint32(16, width)
  new DataView(out.buffer).setUint32(20, height)
  return out
}

const pageOf = (head: string, body: string) => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`
const bots = /bot|crawler/i
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { origin, pathname } = new URL(request.url)
    const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    const ua = request.headers.get('user-agent') ?? ''
    const routes: Record<string, () => Response> = {
      '/robots.txt': () => new Response(`Sitemap: ${origin}/sitemap.xml`),
      '/sitemap.xml': () => new Response(`<urlset><url><loc>${origin}/</loc></url></urlset>`),
      '/': () =>
        html(
          pageOf(
            '<title>Acme</title>',
            '<a href="/vans">Vans</a> <a href="/about#team">About</a> <a href="/brochure.pdf">PDF</a> <a href="https://elsewhere.test/">x</a>',
          ),
        ),
      '/vans': () => html(pageOf('<title>Vans</title>', '<a href="/vans/large">Large</a> <a href="/hidden">x</a>')),
      '/about': () => html(pageOf('<title>About</title><meta name="robots" content="noindex">', '')),
      '/vans/large': () => html(pageOf('<title>Large vans</title>', '')),
      '/hidden': () => html(pageOf(`<title>Hidden</title><link rel="canonical" href="${origin}/vans">`, '')),
      '/cloaked': () =>
        html(
          bots.test(ua)
            ? pageOf('<title>Best vans cheap vans</title>', 'vans '.repeat(50))
            : pageOf('<title>Acme</title>', 'Rent a van in Bratislava from our depot near the airport today.'),
        ),
      '/botwall': () => (bots.test(ua) ? new Response('denied', { status: 403 }) : html(pageOf('<title>Acme</title>', 'Rent a van.'))),
      '/wall': () => new Response('denied', { status: 403 }),
      '/same': () => html(pageOf('<title>Acme</title>', 'Rent a van in Bratislava from our depot near the airport today.')),
      '/video.mp4': () => new Response(mp4(12), { headers: { 'content-type': 'video/mp4' } }),
      '/long.mp4': () => new Response(mp4(120), { headers: { 'content-type': 'video/mp4' } }),
      '/fake.mp4': () => new Response('<!doctype html><html><body>not found</body></html>', { headers: { 'content-type': 'video/mp4' } }),
      '/og.png': () => new Response(png(1200, 630, 5000), { headers: { 'content-type': 'image/png' } }),
      '/pixel.png': () => new Response(png(1, 1), { headers: { 'content-type': 'image/png' } }),
      // chunked: no Content-Length, so only reading the bytes finds the size
      '/chunked.png': () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(png(1200, 630, 3000))
              controller.enqueue(new Uint8Array(3000))
              controller.close()
            },
          }),
          { headers: { 'content-type': 'image/png' } },
        ),
    }
    return routes[pathname]?.() ?? new Response('nope', { status: 404 })
  },
})
const origin = `http://localhost:${server.port}`
afterAll(() => server.stop(true))

const run = (check: unknown, url = origin) =>
  runCheck({
    business: { id: 'acme' } as Business,
    asset: { id: 'site', kind: 'website', url } as Asset,
    item: { check: Check.parse(check) } as LoadedItem,
  })
const http = (body: string, expect: unknown[]) => {
  const local = Bun.serve({ port: 0, fetch: () => new Response(body, { headers: { 'content-type': 'text/html' } }) })
  return run({ kind: 'http', requests: [{ path: '/', expect }] }, `http://localhost:${local.port}`).finally(() => local.stop(true))
}

describe('values', () => {
  test('are trimmed, and blank is missing', async () => {
    expect(await assertValue('d', '   ', {})).toBe('d is missing')
    expect(await assertValue('d', ' \n ', { optional: true })).toBeUndefined()
    expect(await assertValue('t', '  Acme  ', { equals: 'Acme' })).toBeUndefined()
    expect(await assertValue('topics', [' ', ''], {})).toBe('topics is missing')
  })
})

describe('select', () => {
  test('junk: a clean tag no longer hides a junk one', async () => {
    const outcome = await http(pageOf('<meta property="og:image" content="https://a.test/og.png"><meta property="og:image" content=" ">', ''), [
      { select: 'meta[property="og:image"]', attr: 'content', absolute_url: true },
    ])
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is missing') })
  })

  test('any asks for one of the matches only', async () => {
    const outcome = await http(
      pageOf('<script type="application/ld+json">{"@type":"WebSite"}</script><script type="application/ld+json">{"@type":"Thing"}</script>', ''),
      [{ select: 'script[type="application/ld+json"]', any: true, matches: 'WebSite' }],
    )
    expect(outcome.state).toBe('pass')
  })

  test('junk: differs_from fails a description that is the title', async () => {
    const head = '<title>Vans to rent in Bratislava</title><meta name="description" content="Vans to rent in Bratislava!">'
    const outcome = await http(pageOf(head, ''), [{ select: 'meta[name="description"]', attr: 'content', differs_from: [{ select: 'head > title' }] }])
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is a copy of head > title') })
    const fine = await http(pageOf('<title>Vans</title><meta name="description" content="Rent a van by the day.">', ''), [
      { select: 'meta[name="description"]', attr: 'content', differs_from: [{ select: 'head > title' }] },
    ])
    expect(fine.state).toBe('pass')
  })

  test('junk: visible_text fails a value only the markup has', async () => {
    const hidden = pageOf('<meta name="x" content="+421 900 123 456">', '<p style="display:none">+421 900 123 456</p><p>Call us</p>')
    expect((await http(hidden, [{ select: 'meta[name="x"]', attr: 'content', visible_text: true }])).state).toBe('fail')
    const shown = pageOf('<meta name="x" content="+421 900 123 456">', '<p>Call us: 0900/123 456</p>')
    expect((await http(shown, [{ select: 'meta[name="x"]', attr: 'content', visible_text: true }])).state).toBe('pass')
  })
})

describe('jsonld', () => {
  const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
  const spec = { jsonld: { type: 'Organization', required: ['name', 'url'], visible: ['name', 'telephone'] } }

  test('junk: a bare @type fails', async () => {
    const outcome = await http(pageOf(ld({ '@context': 'https://schema.org', '@type': 'Organization' }), ''), [spec])
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('has no name, url') })
  })

  test('junk: invented facts the page never shows fail', async () => {
    const data = { '@type': 'Organization', name: 'Acme s.r.o.', url: 'https://acme.test', telephone: '+421 2 1234 5678' }
    const outcome = await http(pageOf(ld(data), '<footer>Acme s.r.o.</footer>'), [spec])
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('telephone "+421 2 1234 5678"') })
  })

  test('finds nodes in @graph, and passes when the page shows the facts', async () => {
    const data = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Acme' },
        { '@type': 'Organization', name: 'Acme s.r.o.', url: 'https://acme.test', telephone: '+421 2 1234 5678' },
      ],
    }
    const outcome = await http(pageOf(ld(data), '<footer>Acme s.r.o. · tel. 02/1234 5678</footer>'), [spec])
    expect(outcome.state).toBe('pass')
  })

  test('a block that does not parse fails', async () => {
    expect((await http(pageOf('<script type="application/ld+json">{oops</script>', ''), [spec])).evidence).toContain("doesn't parse")
  })
})

describe('follow', () => {
  const og = { follow: { status: 200, sniff: 'image' as const, image: { width: 1200, height: 630 }, min_bytes: 2000, max_bytes: 5_000_000 } }

  test('junk: a video URL that serves HTML as video/mp4 fails', async () => {
    const failure = await assertValue('og:video', '/fake.mp4', { follow: { status: 200, content_type: 'video/', sniff: 'video' } }, origin)
    expect(failure).toContain('is html by its bytes, not a video (served as video/mp4)')
  })

  test('video: duration, codec and width from the file', async () => {
    const video = { follow: { status: 200, video: { min_s: 3, max_s: 60, codecs: ['avc1', 'h264'], min_width: 640 } } }
    expect(await assertValue('v', '/video.mp4', video, origin)).toBeUndefined()
    expect(await assertValue('v', '/long.mp4', video, origin)).toContain('120.0 s, over 60 s')
    expect(mp4Info(mp4(5, 'hvc1'))).toMatchObject({ duration_s: 5, codecs: ['hvc1'], width: 1280, height: 720 })
  })

  test('junk: a 1×1 image with the right header fails; the real size passes', async () => {
    expect(await assertValue('og:image', '/pixel.png', og, origin)).toContain('under 2000')
    expect(await assertValue('og:image', '/og.png', og, origin)).toBeUndefined()
  })

  test('junk: a chunked body over max_bytes fails without a Content-Length', async () => {
    expect(await assertValue('i', '/chunked.png', { follow: { status: 200, max_bytes: 4000 } }, origin)).toContain('over 4000 bytes')
  })

  test('sniff tells formats apart by their bytes', () => {
    expect(sniff(png(1, 1))).toBe('png')
    expect(sniff(new TextEncoder().encode(' <svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg')
    expect(sniff(new TextEncoder().encode('%PDF-1.7'))).toBe('pdf')
    expect(sniff(new Uint8Array())).toBe('empty')
  })
})

describe('same_for_ua', () => {
  test('junk: a page cloaked for crawlers fails', async () => {
    const outcome = await run({ kind: 'http', requests: [{ path: '/cloaked', expect: [{ same_for_ua: ['googlebot', 'gptbot'] }] }] })
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('gives googlebot another title') })
  })

  test("a crawler a firewall refuses can't be compared and is skipped; a refused browser is an error", async () => {
    expect((await run({ kind: 'http', requests: [{ path: '/botwall', expect: [{ same_for_ua: ['googlebot'] }] }] })).state).toBe('pass')
    const wall = await run({ kind: 'http', requests: [{ path: '/wall', expect: [{ same_for_ua: ['googlebot'] }] }] })
    expect(wall).toMatchObject({ state: 'error', evidence: expect.stringContaining('answered 403: the host refused the checker') })
  })

  test('the same page for everyone passes', async () => {
    expect((await run({ kind: 'http', requests: [{ path: '/same', expect: [{ same_for_ua: ['googlebot', 'gptbot'] }] }] })).state).toBe('pass')
  })
})

describe('crawl', () => {
  test('junk: a sitemap that lists only the home page no longer shrinks the sample, and the pages it leaves out are named', async () => {
    const outcome = await run({ kind: 'crawl', pages: 6, expect: [{ select: 'head > title', min_length: 3 }, { in_sitemap: true }] })
    expect(outcome.state).toBe('fail')
    // found by links, two levels down; files, other hosts and fragments are left out
    expect(outcome.evidence).toContain('/vans: linked from the site but not in the sitemap')
    expect(outcome.evidence).toContain('/vans/large: linked from the site but not in the sitemap')
    // a noindex page and one that canonicalizes elsewhere needn't be listed
    expect(outcome.evidence).not.toContain('/about:')
    expect(outcome.evidence).not.toContain('/hidden:')
    expect(outcome.evidence).not.toContain('brochure')
    // /about (noindex) and /hidden (a canonical elsewhere) are left out of the sample, not only of the sitemap's duty
    expect(outcome.evidence).toContain('3 pages (the home page, 0 from the sitemap, 2 found by links)')
  })
})

test('visible text leaves out scripts, styles and hidden elements, not a class named hidden', async () => {
  const text = await visibleText(
    pageOf(
      '<title>T</title><style>p{}</style>',
      '<p>One</p><div hidden><p>Two <span>deep</span></p></div><script>three()</script><p aria-hidden="true">four</p><p>Five</p>',
    ),
  )
  expect(text).toBe('One Five')
  // Tailwind's `hidden md:flex` is a class, not the attribute; an unclosed hidden element ends with its parent
  expect(await visibleText(pageOf('', '<div class="items-center hidden md:flex">Call +421 900</div>'))).toBe('Call +421 900')
  expect(await visibleText(pageOf('', '<ul><li hidden>x<li>y</ul><p>Address</p>'))).toBe('Address')
})

test('visible text keeps a panel collapsed by content-visibility, and leaves out visibility: hidden', async () => {
  // a server-rendered closed accordion panel (modo-ui): collapsed and inert, its answer still the page's text
  const panel = '<div role="region" style="content-visibility:hidden;height:0;overflow:hidden" inert=""><p>Answer</p></div>'
  expect(await visibleText(pageOf('', `<p>Question</p>${panel}`))).toBe('Question Answer')
  const hiding = [
    'visibility:hidden',
    'color:red;visibility:hidden',
    'color: red; visibility: hidden',
    ' visibility:hidden',
    '\nvisibility:hidden',
    'color:red;  visibility:hidden',
    'color:red;\nvisibility:hidden',
    'color:red;\tvisibility:hidden',
    'VISIBILITY : HIDDEN !important',
    'display :none',
    'color:red;&#10;display: none',
    '/* c */display:none',
    'display:/* x */none',
    'visibility:collapse',
  ]
  for (const style of hiding) expect(await visibleText(pageOf('', `<p>Shown</p><p style="${style}">Not</p>`)), style).toBe('Shown')
  for (const style of ['content-visibility:hidden', 'color:red; content-visibility: hidden', 'visibility:visible', 'display:noneish'])
    expect(await visibleText(pageOf('', `<p>Shown</p><p style="${style}">Kept</p>`)), style).toBe('Shown Kept')
  // hidden by an attribute and by its style at once: counted once, so the text after it stays
  expect(await visibleText(pageOf('', '<div hidden style="display:none"><p>Not</p></div><p>After</p>'))).toBe('After')
  expect(await visibleText(pageOf('', '<div style="visibility:hidden"><p style="display:none">Not</p><p>Still not</p></div><p>After</p>'))).toBe('After')
})

describe('from the review', () => {
  test('a crawl dedupes a page reached under another spelling, and skips broken links without a sitemap', async () => {
    const local = Bun.serve({
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url)
        const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } })
        if (pathname === '/') return html(pageOf('<title>Acme home</title>', '<a href="/home">Home</a> <a href="/gone">x</a> <a href="/vans">Vans</a>'))
        if (pathname === '/home') return Response.redirect(new URL('/', request.url).href, 301)
        if (pathname === '/vans') return html(pageOf('<title>Vans</title>', ''))
        return new Response('no', { status: 404 })
      },
    })
    const outcome = await run({ kind: 'crawl', pages: 5, expect: [{ select: 'head > title', unique: true }] }, `http://localhost:${local.port}`)
    local.stop(true)
    expect(outcome).toMatchObject({ state: 'pass', evidence: '2 pages (the home page, 0 from the sitemap, 1 found by links)' })
  })

  test('a nested node needs not be complete when a block of its own is; FAQ markup is read as text', async () => {
    const ld = `<script type="application/ld+json">${JSON.stringify([
      { '@type': 'Organization', name: 'Acme', url: 'https://acme.test' },
      { '@type': 'Article', publisher: { '@type': 'Organization', name: 'Acme' } },
      {
        '@type': 'FAQPage',
        mainEntity: [{ '@type': 'Question', name: 'Open on Sunday?', acceptedAnswer: { '@type': 'Answer', text: '<p>No, <b>closed</b>.</p>' } }],
      },
    ])}</script>`
    const body = '<p>Acme</p><h3>Open on Sunday?</h3><p>No, closed.</p>'
    expect((await http(pageOf(ld, body), [{ jsonld: { type: 'Organization', required: ['name', 'url'] } }])).state).toBe('pass')
    expect((await http(pageOf(ld, body), [{ jsonld: { type: 'Answer', visible: ['text'] } }])).state).toBe('pass')
  })

  test('a malformed MP4 box does not throw or hang', () => {
    const bad = mp4(5)
    // an stsd entry of size 0 with a huge count
    const at = bad.findIndex((_, i) => String.fromCharCode(...bad.subarray(i, i + 4)) === 'stsd')
    new DataView(bad.buffer).setUint32(at + 8, 0xffffffff)
    new DataView(bad.buffer).setUint32(at + 12, 0)
    expect(() => mp4Info(bad)).not.toThrow()
    expect(() => mp4Info(bad.subarray(0, 60))).not.toThrow()
  })
})
