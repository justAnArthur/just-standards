import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { refOf, testSite } from '../fixtures/harness.ts'
import { snapshot } from './page.ts'
import { uncover } from './probe.ts'

const wall = (inside: string, attributes = '') => `<button type="button">See prices</button>
  <div id="wall" ${attributes} style="position:fixed;inset:0;background:#fff;z-index:10">${inside}</div>`
const drop = "document.getElementById('wall').remove()"

const site = testSite({
  '/closable': wall(`<p>News</p><button type="button" onclick="${drop}">Close</button>`),
  '/escape': `${wall('<p>Press Escape</p>')}<script>addEventListener('keydown', e => e.key === 'Escape' && ${drop})</script>`,
  '/second': wall(`<button type="button" onclick="this.remove()">Later</button><button type="button" onclick="${drop}">Continue</button>`),
  '/stays': wall('<p>Wait</p><button type="button">Nothing</button>'),
  '/barred': wall(`<p>Join</p><button type="button" onclick="${drop}">Subscribe</button>`),
  '/asks': wall(`<form><input type="email" name="e"><button type="button" onclick="${drop}">Subscribe</button></form>`),
  '/sends': wall(`<button type="button" onclick="fetch('/consent', { method: 'POST' }).then(() => ${drop}).catch(() => {})">Fine</button>`),
  '/vendor': wall(`<button type="button" onclick="fetch('http://127.0.0.1:1/consent', { method: 'POST' }).then(() => ${drop}).catch(() => {})">Fine</button>`),
  '/tracked': wall(
    `<button type="button" onclick="fetch('https://www.google-analytics.com/g/collect', { method: 'POST' }).then(() => ${drop}).catch(() => {})">Fine</button>`,
  ),
  '/window': wall(`<button type="button" onclick="window.open('/goal')">Fine</button>`),
  '/branch': wall(`<select id="s"><option value="">Choose your branch</option><option>Trnava</option></select>
    <button type="button" onclick="if (document.getElementById('s').value) ${drop}">Continue</button>`),
  '/age': wall(
    `<label><input type="checkbox" id="c">I am 18</label><button type="button" onclick="if (document.getElementById('c').checked) ${drop}">Enter</button>`,
  ),
  '/postcode': wall(`<input id="t" aria-label="Postcode"><button type="button" onclick="if (document.getElementById('t').value) ${drop}">Continue</button>`),
  '/newsletter': wall(`<form><input type="email" name="e"><label><input type="checkbox">I agree</label><button type="button">Subscribe</button></form>`),
  '/slide': `<div style="position:relative;width:300px;height:100px"><div style="opacity:0"><button type="button">See prices</button></div>
    <div style="position:absolute;inset:0;background:#fff">Another slide</div></div>`,
  '/frame': wall('<iframe src="/framed"></iframe>'),
  '/framed': '<button type="button">Accept all</button>',
  '/clickable': wall(`<div style="cursor:pointer" onclick="${drop}">Got it</div>`),
  '/veil': wall('<p>Just a veil</p>'),
  '/link-only': wall('<a href="/goal">Enter the site</a>'),
  '/navigates': wall(`<button type="button" onclick="location.href='/veil'">Onwards</button>`),
  '/holder': `<style>#h::after { content: ''; position: absolute; inset: 0 }</style><div id="h" style="position:relative;width:300px"><button type="button">See prices</button></div>`,
  '/held': `<style>#h::after { content: ''; position: absolute; inset: 0 }</style><div id="h" style="position:relative;width:300px"><button type="button">See prices</button><button type="button">Other</button></div>`,
  // a sign that closes, beside a button the program may not press
  '/close-sign': wall(`<div class="x" onclick="${drop}">&times;</div><form><input type="email" name="e"><button type="button">Subscribe</button></form>`),
  '/close-leaf': wall(`<span>✕</span><button type="button">Subscribe</button>`),
  '/no-thanks': wall(`<a href="/T1/index.html">No thanks</a><button type="button">Subscribe</button>`),
  '/policy': wall(
    `<a href="/privacy">Privacy policy</a> <a href="/cookies">Cookie settings</a> <a href="/T1/terms">Terms</a><button type="button">Subscribe</button>`,
  ),
  // backdrops that close on a click of their own
  '/backdrop': `${wall('<div style="margin:200px auto;width:200px;height:200px">Offer</div>')}<script>
    const wall = document.getElementById('wall')
    wall.addEventListener('click', e => e.target === wall && wall.remove())</script>`,
  '/corner': `<button type="button">See prices</button><div id="wall" style="position:fixed;inset:0;z-index:10;background:#0008">
    <div style="position:absolute;left:0;top:0;width:100%;height:100px"><a href="#">Menu</a></div></div><script>
    const wall = document.getElementById('wall')
    wall.addEventListener('click', e => e.target === wall && e.clientY > 100 && wall.remove())</script>`,
  // a header and a footer that stay: a control parked under one is not covered
  '/sticky': `<div style="position:fixed;top:0;left:0;right:0;height:200px;background:#eee">Header</div>
    <div style="position:fixed;bottom:0;left:0;right:0;height:200px;background:#eee">Footer</div>
    <div style="height:2000px"></div><button type="button">See prices</button><div style="height:2000px"></div>`,
  '/loading': `${wall('<p>Loading</p>')}<script>setTimeout(() => ${drop}, 7000)</script>`,
})
afterAll(site.stop)
const canRun = await canLaunch()

const uncovered = (path: string) =>
  site.visit(path, async session => {
    const seen = await snapshot(session.page)
    return uncover(session, refOf(seen, 'button', 'See prices'))
  })

describe.skipIf(!canRun)('uncover', () => {
  test.concurrent.each(['/closable', '/escape', '/second'])(
    '%s is got past',
    async path => expect(await uncovered(path)).toMatchObject({ stillCovered: false, barred: [], control: { name: 'See prices', field: false } }),
    90_000,
  )

  test.concurrent.each(['/stays', '/veil'])(
    '%s stays',
    async path => {
      const found = await uncovered(path)
      expect(found).toMatchObject({ stillCovered: true, barred: [] })
      expect(found.unsure).toBeUndefined()
    },
    90_000,
  )

  test.concurrent(
    'a barred button is never pressed, and says whether it asks for data',
    async () => {
      expect(await uncovered('/barred')).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe', asksData: false }] })
      expect(await uncovered('/asks')).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe', asksData: true }] })
    },
    90_000,
  )

  test.concurrent(
    'a button whose request is refused is barred',
    async () => {
      for (const path of ['/sends', '/vendor', '/tracked', '/window'])
        expect(await uncovered(path), path).toMatchObject({ stillCovered: true, barred: [{ name: 'Fine' }] })
      expect(site.served.filter(line => line.startsWith('POST '))).toEqual([])
    },
    90_000,
  )

  test.concurrent.each(['/frame', '/clickable', '/link-only', '/held', '/branch', '/age', '/postcode', '/slide'])(
    '%s can’t be proven',
    async path => expect((await uncovered(path)).unsure).toBe(true),
    90_000,
  )

  test.concurrent.each(['/close-sign', '/close-leaf', '/no-thanks'])(
    '%s: a way past that is no button leaves it unproven',
    async path => expect((await uncovered(path)).unsure).toBe(true),
    90_000,
  )

  test.concurrent(
    'a box to tick beside an e-mail field is part of what asks for data',
    async () => {
      const found = await uncovered('/newsletter')
      expect(found).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe', asksData: true }] })
      expect(found.unsure).toBeUndefined()
    },
    90_000,
  )

  test.concurrent(
    'links to the site’s rules are no way past',
    async () => {
      const found = await uncovered('/policy')
      expect(found).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe' }] })
      expect(found.unsure).toBeUndefined()
    },
    90_000,
  )

  test.concurrent.each(['/backdrop', '/corner', '/sticky', '/loading'])(
    '%s is not covered in the end',
    async path => expect(await uncovered(path)).toMatchObject({ stillCovered: false }),
    90_000,
  )

  test.concurrent(
    'a page that goes elsewhere proves nothing',
    async () => {
      expect(await uncovered('/navigates')).toMatchObject({ stillCovered: false, unsure: true })
    },
    90_000,
  )

  test.concurrent(
    'a holder’s pseudo-element with nothing else to press stays',
    async () => {
      const found = await uncovered('/holder')
      expect(found).toMatchObject({ stillCovered: true, barred: [] })
      expect(found.unsure).toBeUndefined()
    },
    90_000,
  )
})
