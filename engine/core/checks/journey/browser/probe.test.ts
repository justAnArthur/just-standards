import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { refOf, testSite } from '../fixtures/harness.ts'
import { snapshot } from './page.ts'
import { lastPage, pressEffects } from './probe.ts'
import { PICTURE_SCALE, type PressEffects } from '../run.ts'

const site = testSite({
  '/press': `<button type="button">Noop</button>
    <button type="button" onclick="document.querySelector('p').textContent = 'shown'">Writes</button>
    <button type="button" onclick="alert('x')">Alerts</button>
    <button type="button" onclick="window.open('/goal')">Pops</button>
    <button type="button" onclick="location.href = 'mailto:a@acme.test'">Mails</button>
    <button type="button" onclick="fetch('/goal')">Asks</button>
    <button type="button" onclick="fetch('/goal', { method: 'POST' }).catch(() => {})">Posts</button>
    <a href="/file" download>Gets</a> <a href="/last">Leads</a>
    <p></p>`,
  // what a visitor sees and no text tells: a scroll, a drawer that slides in, the focus moved, a form's own bubble
  '/seen': `<title>Hotel Lux</title><button type="button" onclick="document.getElementById('form').scrollIntoView()">Scrolls</button>
    <button type="button" onclick="document.getElementById('drawer').style.transform = 'none'">Slides</button>
    <button type="button" onclick="document.getElementById('field').focus()">Focuses</button>
    <form><input name="arrival" aria-label="Arrival" required><button>Unfilled</button></form>
    <a href="/seen" onclick="event.preventDefault()">Here</a>
    <input id="field" aria-label="Guests">
    <div id="drawer" style="position:fixed;right:0;top:0;width:300px;height:300px;background:#cde;transform:translateX(100%);transition:transform .2s">Drawer</div>
    <div style="height:3000px"></div><div id="form">Form</div><div style="height:3000px"></div>`,
  // a button that waits for a choice, and says nothing of it
  '/choice/calendar': `<div>${Array.from({ length: 30 }, (_, i) => `<div style="float:left;width:30px">${i + 1}</div>`).join('')}</div><br><button type="button">Book</button>`,
  '/choice/times': '<button type="button">10:00</button><button type="button">11:30</button><button type="button">Book</button>',
  '/choice/grid': '<div role="grid"><div role="gridcell">Mon</div></div><button type="button">Book</button>',
  '/choice/radio': '<label><input type="radio" name="r" style="display:none">Double</label><button type="button">Book</button>',
  '/choice/select': '<select><option>Choose</option><option>Trnava</option></select><button type="button">Book</button>',
  '/choice/picker': '<input readonly aria-label="Arrival"><button type="button">Book</button>',
  '/choice/toggle': '<button type="button" aria-pressed="false">Double</button><button type="button">Book</button>',
  '/chosen/radio':
    '<label><input type="radio" name="r" checked>Double</label><label><input type="radio" name="r">Single</label><button type="button">Book</button>',
  '/chosen/toggle':
    '<button type="button" aria-pressed="true">Double</button><button type="button" aria-pressed="false">Single</button><button type="button">Book</button>',
  '/chosen/header': '<header><select><option>EN</option><option>SK</option></select></header><p>Open 10:00</p><button type="button">Book</button>',
  '/chosen/hidden':
    '<div style="display:none"><label><input type="checkbox">Statistics</label></div><input type="email" aria-label="News"><button type="button">Book</button>',
  '/styled': `<style>button:hover, button:focus { background: #f00; outline: 5px solid #00f; box-shadow: 0 0 20px #000 }</style><button type="button">Noop</button>`,
  '/file': () => new Response('x', { headers: { 'content-disposition': 'attachment', 'content-type': 'application/pdf' } }),
  '/last': `<h1> Book  a table </h1><p>Times</p><form><input type="date" name="day"><input type="text" name="off" disabled><input type="hidden" name="h">
    <textarea name="note"></textarea><select name="guests"><option>2</option></select><input type="submit" value="Send"></form>
    <div style="position:relative"><input type="tel" name="under"><div style="position:absolute;inset:0;background:#fff">x</div></div>
    <input name="tiny" style="width:1px;height:1px;border:0;padding:0">`,
})
afterAll(site.stop)
const canRun = await canLaunch()

const quiet: PressEffects = {
  address: false,
  text: false,
  tree: false,
  picture: false,
  focus: false,
  idle: false,
  request: false,
  dialog: false,
  popup: false,
  download: false,
  away: false,
  refused: false,
  loading: false,
}

describe.skipIf(!canRun)('pressEffects', () => {
  const pressed = (name: string, role = 'button', path = '/press') =>
    site.visit(
      path,
      async session => {
        const seen = await snapshot(session.page)
        return (await pressEffects(session, seen, refOf(seen, role, name))).effects
      },
      { scale: PICTURE_SCALE },
    )

  test('a button that does nothing', async () => expect(await pressed('Noop')).toEqual(quiet), 30_000)

  test(
    'what the pointer and the focus do to the button itself is nothing',
    async () => expect(await pressed('Noop', 'button', '/styled')).toEqual(quiet),
    30_000,
  )

  test.each<[string, keyof PressEffects, string]>([
    ['Scrolls', 'picture', 'button'],
    ['Slides', 'picture', 'button'],
    ['Focuses', 'focus', 'button'],
    ['Unfilled', 'idle', 'button'],
    ['Here', 'idle', 'link'],
  ])('%s shows as %s, which no text tells', async (name, effect, role) => expect((await pressed(name, role, '/seen'))![effect]).toBe(true), 30_000)

  test.each<[string, keyof PressEffects, string]>([
    ['Writes', 'text', 'button'],
    ['Alerts', 'dialog', 'button'],
    ['Pops', 'popup', 'button'],
    ['Mails', 'away', 'button'],
    ['Asks', 'request', 'button'],
    ['Posts', 'refused', 'button'],
    ['Gets', 'download', 'link'],
    ['Leads', 'address', 'link'],
  ])('%s shows as %s', async (name, effect, role) => expect((await pressed(name, role))![effect]).toBe(true), 30_000)
})

describe.skipIf(!canRun)('a dead button', () => {
  const idle = (path: string) =>
    site.visit(path, async session => {
      const seen = await snapshot(session.page)
      return (await pressEffects(session, seen, refOf(seen, 'button', 'Book'))).effects
    })
  test.each(['calendar', 'times', 'grid', 'radio', 'select', 'picker', 'toggle'])(
    'with a choice left to make says nothing: %s',
    async kind => expect((await idle(`/choice/${kind}`))!.idle).toBe(true),
    30_000,
  )
  test.each(['radio', 'toggle', 'header', 'hidden'])('with none left is dead: %s', async kind => expect(await idle(`/chosen/${kind}`)).toEqual(quiet), 30_000)
})

describe.skipIf(!canRun)('lastPage', () => {
  test('its title, heading and the fields a visitor can use', async () => {
    await site.visit('/last', async session => {
      const page = await lastPage(session)
      expect(page.heading).toBe('Book a table')
      expect(page.text).toContain('Times')
      expect(page.fields).toEqual([
        { type: 'date', name: 'day' },
        { type: 'textarea', name: 'note' },
        { type: 'select', name: 'guests' },
      ])
    })
  }, 40_000)
})
