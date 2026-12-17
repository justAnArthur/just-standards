import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { BUY } from './check.ts'

setDefaultTimeout(120_000)
const available = await browserAvailable('content/buy-links')

const open: { stop(): void }[] = []
type Pages = Parameters<typeof serve>[0]
/** The item's result on a site of these pages; a body alone is the home page. */
async function checked(pages: string | Pages) {
  const site = serve(typeof pages === 'string' ? { '/': html(pages) } : pages)
  open.push(site)
  return checkItem('content/buy-links', site.url('/'))
}
afterAll(async () => {
  for (const site of open) site.stop()
  await closeBrowser()
})

const buy = '<a class="buy" href="#"><span>Kúpiť</span> <svg width="7" height="11"><path d="M0 0L5 5"/></svg></a>'
const script = (code: string) => `<script>${code}</script>`

test('words that ask to buy or order, as the whole text', () => {
  for (const text of [
    'Kúpiť',
    'KÚPIŤ TERAZ',
    'Buy now',
    'Order online',
    'Add to cart',
    'Do košíka',
    'Objednať sa',
    'Jetzt kaufen',
    'In den Warenkorb',
    'Buy →',
    'Kúpiť za 12,90 €',
  ])
    expect(`${text}: ${BUY.test(text)}`).toBe(`${text}: true`)
  for (const text of [
    'Order by price',
    'Order status',
    'Purchase history',
    'Order form',
    'Buy guide',
    'Checkout our blog',
    'Compra segura',
    'Compra protetta',
    'Book',
    'Order 12',
    'How to buy',
    'Objednávky',
    'Shop',
    'Kupón',
  ])
    expect(`${text}: ${BUY.test(text)}`).toBe(`${text}: false`)
})

describe.skipIf(!available)('buy-links', () => {
  test('junk: buy links with no address and no script that listens fail, whatever else the page runs', async () => {
    const dead = {
      '/': html(
        `${buy}${buy}<p id="n">0</p>${script(`setInterval(() => { document.getElementById('n').textContent++ }, 500); addEventListener('scroll', () => {})`)}`,
      ),
      '/wine': html('<a href="">Buy now</a><a href="#kupit">Order</a><a href="javascript:void(0)">Order online</a><script nomodule src="/old.js"></script>'),
    }
    expect(await checked(dead)).toMatchObject({
      state: 'fail',
      evidence: expect.stringMatching(
        /^\/: "Kúpiť" \(2 links\), whose address is "#", leads nowhere; \/wine: "Buy now", whose address is "", leads nowhere; .*"#kupit".*"javascript:void\(0\)"/,
      ),
    })
    const slide = '<ul><li class="slide slick-active"><a class="btn btn-active" href="#">Kúpiť</a></li></ul>'
    expect((await checked(slide)).state).toBe('fail')
    const shadow = script(`document.getElementById('shop').attachShadow({ mode: 'open' }).innerHTML = '<a href="#">Buy now</a>'`)
    expect((await checked(`<div id="shop"></div>${shadow}`)).state).toBe('fail')
  })

  test('a script that listens on the link passes: on it or inside it, late, through React or jQuery', async () => {
    for (const code of [
      `document.querySelector('.buy').addEventListener('click', () => {})`,
      `document.querySelector('.buy').addEventListener('touchend', () => {})`,
      `document.querySelector('.buy span').onclick = () => {}`,
      // held back until the visitor first moves, as caching plugins do
      `addEventListener('mousemove', () => setTimeout(() => { document.querySelector('.buy').onclick = () => false }, 300), { once: true })`,
      `document.querySelector('.buy')['__reactProps$x1'] = { onClick() {} }; document.body.addEventListener('click', () => {})`,
      `window.jQuery = { _data: node => node === document ? { click: [{ selector: '.buy' }] } : undefined }; document.addEventListener('click', () => {})`,
    ])
      expect(`${code}: ${(await checked(`<a href="/about">About</a>${buy}${script(code)}`)).state}`).toBe(`${code}: pass`)
  })

  test('a script that hears every tap, or only the touch going down, proves nothing: a person must tap it', async () => {
    for (const code of [
      `document.addEventListener('click', e => { if (e.target.closest('.menu')) e.preventDefault() })`,
      `document.querySelectorAll('a').forEach(a => a.addEventListener('click', () => {}))`,
      `document.querySelector('.buy').addEventListener('touchstart', () => {})`,
      `document.querySelector('.buy').addEventListener('mousedown', () => {})`,
      `addEventListener('hashchange', () => {})`,
      `window.jQuery = { _data: node => node === document ? { click: [{ selector: 'a' }] } : undefined }; document.addEventListener('click', () => {})`,
      // what silences every placeholder link
      `window.jQuery = { _data: node => node === document ? { click: [{ selector: 'a[href^="#"]' }] } : undefined }; document.addEventListener('click', () => {})`,
      `document.querySelectorAll('a[href^="#"]').forEach(a => a.addEventListener('click', e => e.preventDefault()))`,
      // next/link, and a wrapper that closes a menu
      `document.querySelectorAll('a').forEach(a => { a['__reactProps$x1'] = { onClick() {} } }); document.body.addEventListener('click', () => {})`,
      `document.querySelector('.buy').parentElement['__reactProps$x1'] = { onClick() {} }; document.body.addEventListener('click', () => {})`,
      `document.querySelector('.buy').addEventListener('mouseenter', () => {})`,
    ])
      expect(`${code}: ${(await checked(`<a href="/about">About</a><a href="#">Top</a>${buy}${script(code)}`)).state}`).toBe(`${code}: manual`)
  })

  test('what a person must tap is named in the evidence', async () => {
    const outcome = await checked(`${buy}${buy}${script(`document.addEventListener('click', () => {})`)}`)
    expect(outcome).toMatchObject({ state: 'manual', evidence: expect.stringContaining('/: "Kúpiť" (2 links), whose address is "#": scripts listen') })
  })

  test('no link is ever tapped', async () => {
    const taps: string[] = []
    const tell = script(
      `for (const type of ['click', 'touchstart', 'pointerdown', 'mousedown']) document.querySelector('.buy').addEventListener(type, () => fetch('/tap?' + type))`,
    )
    await checked({
      '/': html(buy + tell),
      '/tap': request => {
        if (new URL(request.url).search) taps.push(request.url)
        return new Response('ok')
      },
    })
    expect(taps).toEqual([])
  })

  test('the current page, sold out, hidden, a submenu, an SVG link and another page under a <base> are no dead button', async () => {
    const outcome = await checked(
      `<a href="/shop">Buy now</a><svg width="50" height="20"><a href="/map"><text y="15">Map</text></a></svg>
       <a href="#" aria-current="page">Objednať</a><ul class="menu"><li class="current-menu-item"><a href="#">Objednať</a></li></ul><a href="#" aria-disabled="true">Kúpiť</a><a href="#" style="pointer-events:none">Kúpiť</a>
       <a href="#" style="display:none">Kúpiť</a><a href="#offer">Order now</a><p id="offer">Offer</p>
       <ul><li><a href="#">Objednať</a><button>v</button><ul><li><a href="/pizza">Pizza</a></li></ul></li></ul>`,
    )
    expect(outcome).toMatchObject({ state: 'pass', evidence: expect.stringContaining('has an address: 7 links') })
    const menus = ['<div class="navbar"><ul><li class="active">', '<nav><ul><li class="is-active">', '<ol class="breadcrumb"><li class="active">']
    expect((await checked(menus.map(menu => `${menu}<a href="#">Objednať</a></li></ul></ol></nav></div>`).join(''))).state).toBe('pass')
    expect((await checked({ '/': html('<a href="/shop">Buy now</a>'), '/a/wine': html(buy, '<base href="/">') })).state).toBe('pass')
  })

  test('a site that sells nothing by a link: not applicable', async () => {
    const held = '<script nomodule src="/old.js"></script><script type="text/plain" data-consent="marketing" src="/ads.js"></script>'
    expect(await checked(`<h1>Acme</h1><a href="/about">About</a><a href="#">Top</a>${held}`)).toMatchObject({ state: 'na' })
  })

  test("a script the checker didn't get may hold the handler or the link: couldn't measure", async () => {
    const page = html(`${buy}<script src="/shop.js"></script>`)
    const busy = () => new Response('busy', { status: 503 })
    expect(await checked({ '/': page, '/shop.js': busy })).toMatchObject({ state: 'error', evidence: expect.stringContaining('/shop.js') })
    expect((await checked({ '/': html('<div id="root"></div><script src="/shop.js"></script>'), '/shop.js': busy })).state).toBe('error')
    expect((await checked({ '/': html('<a href="/shop">Buy now</a><script src="/shop.js"></script>'), '/shop.js': busy })).state).toBe('error')
    // one still on its way, asked for when the visitor first moves
    const slow = () => new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/javascript' } })
    const late = script(
      `addEventListener('mousemove', () => { const s = document.createElement('script'); s.src = '/slow.js'; document.head.append(s) }, { once: true })`,
    )
    expect(await checked({ '/': html(buy + late), '/slow.js': slow })).toMatchObject({ state: 'error', evidence: expect.stringContaining('/slow.js') })
    // loaded under an address with a fragment, and one written as HTML, which no browser runs
    const fine = `<a href="/shop">Buy now</a><script src="/a.js#v2"></script><p id="w"></p>${script(`document.getElementById('w').innerHTML = '<script src="/widget.js"><\\/script>'`)}`
    expect((await checked({ '/': html(fine), '/a.js': () => new Response('1', { headers: { 'content-type': 'text/javascript' } }) })).state).toBe('pass')
    // gone for visitors as well: the button is dead for them
    expect((await checked({ '/': page })).state).toBe('fail')
  })
})
