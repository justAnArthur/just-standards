import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { coverOf } from './cover.ts'
import { click, testSite } from '../fixtures/harness.ts'
import { type Session, snapshot } from './page.ts'

const veil = 'position:fixed;inset:0;background:#fffe;z-index:10'
const site = testSite({
  '/closable': `<a href="/goal">Prices</a><div id="veil" style="${veil}"><p>Our
    newsletter</p><button type="button" onclick="document.getElementById('veil').remove()">Dismiss</button></div>`,
  '/through': `<button type="button">Under glass</button><div style="${veil};pointer-events:none"><p>Glass</p></div>`,
  // a floating label over its field, one that wraps it, and what a button holds
  '/label': `<style>label[for] { position: absolute; left: 0; top: 0; width: 300px; height: 40px }</style>
    <div style="position:relative;height:60px"><input id="floating"><label for="floating">City</label></div>
    <label style="position:relative;display:block">Street <input><span style="position:absolute;inset:0"></span></label>
    <button type="button"><span style="display:block;padding:20px">Held</span></button>`,
  // below the fold under a veil that covers the viewport only, and scrolled out of its own box
  '/out-of-view': `<div style="height:2000px"></div><button type="button">Far below</button>
    <div style="${veil}">Veil</div>
    <div style="position:fixed;left:0;top:0;height:40px;overflow:auto;z-index:20">
      <div style="height:200px"></div><button type="button">Scrolled out</button></div>`,
  // a control in a shadow root, and one slotted into it, under covers of the root's own
  '/shadow': `<div id="own" style="position:relative"></div><div id="slot" style="position:relative"><button type="button">Slotted</button></div>
    <div id="free"><a href="/goal">Passed through</a></div>
    <script>
      const over = '<div style="position:absolute;inset:0;background:#fff">'
      document.getElementById('own').attachShadow({ mode: 'open' }).innerHTML = '<button type="button">Inside</button>' + over + 'Lid</div>'
      document.getElementById('slot').attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>' + over + 'Shade</div>'
      document.getElementById('free').attachShadow({ mode: 'open' }).innerHTML = '<div style="padding:8px"><slot></slot></div>'
    </script>`,
  // a frame under a banner of the page's, a free frame, and a cover inside a frame
  '/frames': `<iframe src="/framed" style="height:80px;border:5px solid;padding:10px"></iframe>
    <iframe src="/inner" style="height:80px"></iframe>
    <div style="position:relative;height:100px"><iframe src="/under" style="height:80px"></iframe>
      <div style="position:absolute;inset:0;background:#fff">Page banner</div></div>`,
  '/framed': '<button type="button">In a frame</button>',
  '/inner': '<button type="button">Under its frame</button><div style="position:fixed;inset:0;background:#fff">Frame banner</div>',
  '/under': '<button type="button">Below the page</button>',
  // pseudo-elements: of a sibling, of the control's holder, of the control itself, and of another link stretched over it
  '/pseudo': `<style>
      .row { position: relative; height: 60px; width: 300px }
      #sibling::before, #holder::after, .stretched::after, #card::after { content: ''; position: absolute; inset: 0 }
    </style>
    <div class="row"><button type="button">By a sibling</button><div id="sibling"></div></div>
    <div class="row" id="holder"><button type="button">By its holder</button></div>
    <div class="row"><a class="stretched" href="/goal">Own stretch</a></div>
    <div class="row"><button type="button" style="position:relative">Under a card</button><a id="card" href="/goal">Card</a></div>`,
  // a page that tries to lie to the hit test
  '/lies': `<div style="position:relative;width:300px;height:60px"><button type="button">Hidden under</button><div style="position:absolute;inset:0;background:#fff">Truth</div></div>
    <button type="button">Free</button>
    <script>
      const free = () => document.querySelector('button:last-of-type')
      document.elementFromPoint = free
      Document.prototype.elementFromPoint = free
      ShadowRoot.prototype.elementFromPoint = free
      Element.prototype.getClientRects = () => []
      Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0 })
      window.getComputedStyle = () => ({ visibility: 'hidden' })
      for (const name of ['filter', 'includes', 'some', 'find', 'map', 'flatMap', 'at', 'slice']) Array.prototype[name] = () => { throw new Error('no ' + name) }
    </script>`,
  // fields named after the properties the hit test reads
  '/clobbered': `<div style="position:relative;width:300px;height:200px"><form id="f">
      ${['getAttribute', 'getClientRects', 'getBoundingClientRect', 'parentElement', 'getRootNode', 'children', 'localName', 'shadowRoot', 'closest', 'innerText'].map(name => `<input type="hidden" name="${name}">`).join('')}
      <button type="button">Submitless</button></form><form style="position:absolute;inset:0;background:#fff"><input type="hidden" name="localName"><input type="hidden" name="children">Lid</form></div>
    <img name="elementFromPoint"><img name="getElementById"><img name="body"><img name="documentElement">`,
})
afterAll(site.stop)
const canRun = await canLaunch()

/** The mark on the line of a control: '' where it has none. */
function mark(page: string, role: string, name: string) {
  const line = page.split('\n').find(line => line.includes(`] ${role} ${JSON.stringify(name)}`))
  if (!line) throw new Error(`no ${role} "${name}" in ${page}`)
  return /\(covered now.*\)$/.exec(line)?.[0] ?? ''
}

const read = (path: string) => site.visit(path, async (session: Session) => (await snapshot(session.page)).text)

describe.skipIf(!canRun)('what covers a control', () => {
  test('a cover marks what it is over, not its own button, and the mark goes when it is closed', async () => {
    await site.visit('/closable', async session => {
      const before = (await snapshot(session.page)).text
      expect(mark(before, 'link', 'Prices')).toBe('(covered now by "Our newsletter Dismiss")')
      expect(mark(before, 'button', 'Dismiss')).toBe('')
      await click(session, 'Dismiss', 'button')
      expect((await snapshot(session.page)).text).not.toContain('covered now')
    })
  }, 30_000)

  test('what a click passes through, the control’s own label and what it holds are no cover', async () => {
    expect(mark(await read('/through'), 'button', 'Under glass')).toBe('')
    const label = await read('/label')
    expect(label).toContain('textbox "City"')
    expect(label).not.toContain('covered now')
  }, 30_000)

  test('a control out of view is not called covered', async () => {
    const away = await read('/out-of-view')
    expect(mark(away, 'button', 'Far below')).toBe('')
    expect(mark(away, 'button', 'Scrolled out')).toBe('')
  }, 30_000)

  test('through shadow roots and slots', async () => {
    const shadow = await read('/shadow')
    expect(mark(shadow, 'button', 'Slotted')).toBe('(covered now by "Shade")')
    expect(mark(shadow, 'link', 'Passed through')).toBe('')
    expect(mark(shadow, 'button', 'Inside')).toBe('(covered now by "Lid")')
  }, 30_000)

  test('through frames: a cover of the page’s over a frame, and one inside it', async () => {
    const frames = await read('/frames')
    expect(mark(frames, 'button', 'In a frame')).toBe('')
    expect(mark(frames, 'button', 'Under its frame')).toBe('(covered now by "Frame banner")')
    expect(mark(frames, 'button', 'Below the page')).toBe('(covered now by "Page banner")')
  }, 30_000)

  test('pseudo-elements cover, except the control’s own', async () => {
    const pseudo = await read('/pseudo')
    expect(mark(pseudo, 'button', 'By a sibling')).toStartWith('(covered now')
    expect(mark(pseudo, 'button', 'By its holder')).toStartWith('(covered now')
    expect(mark(pseudo, 'link', 'Own stretch')).toBe('')
    expect(mark(pseudo, 'button', 'Under a card')).toStartWith('(covered now')
  }, 30_000)

  test('nothing the page replaces is heard', async () => {
    await site.visit('/lies', async session => {
      const [hidden, free] = await session.page.$$('button')
      expect(await coverOf(session.page, hidden!)).toMatchObject({ measured: true, covered: true, by: 'Truth' })
      expect(await coverOf(session.page, free!)).toMatchObject({ measured: true, covered: false })
    })
  }, 30_000)

  test('a field’s name hides no property', async () => {
    await site.visit('/clobbered', async session => {
      const button = await session.page.$('button')
      expect(await coverOf(session.page, button!)).toMatchObject({ measured: true, covered: true, by: 'Lid', name: 'Submitless' })
    })
  }, 30_000)
})
