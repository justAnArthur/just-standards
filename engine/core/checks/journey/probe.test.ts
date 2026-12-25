import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../index.ts'
import { refOf, testSite } from './fixtures/harness.ts'
import { snapshot } from './page.ts'
import { lastPage, pressEffects, uncover } from './probe.ts'
import type { PressEffects } from './run.ts'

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
  '/frame': wall('<iframe src="/framed"></iframe>'),
  '/framed': '<button type="button">Accept all</button>',
  '/clickable': wall(`<div style="cursor:pointer" onclick="${drop}">Got it</div>`),
  '/veil': wall('<p>Just a veil</p>'),
  '/link-only': wall('<a href="/goal">Enter the site</a>'),
  '/navigates': wall(`<button type="button" onclick="location.href='/veil'">Onwards</button>`),
  '/holder': `<style>#h::after { content: ''; position: absolute; inset: 0 }</style><div id="h" style="position:relative;width:300px"><button type="button">See prices</button></div>`,
  '/held': `<style>#h::after { content: ''; position: absolute; inset: 0 }</style><div id="h" style="position:relative;width:300px"><button type="button">See prices</button><button type="button">Other</button></div>`,
  '/press': `<button type="button">Noop</button>
    <button type="button" onclick="document.querySelector('p').textContent = 'shown'">Writes</button>
    <button type="button" onclick="alert('x')">Alerts</button>
    <button type="button" onclick="window.open('/goal')">Pops</button>
    <button type="button" onclick="location.href = 'mailto:a@acme.test'">Mails</button>
    <button type="button" onclick="fetch('/goal')">Asks</button>
    <button type="button" onclick="fetch('/goal', { method: 'POST' }).catch(() => {})">Posts</button>
    <a href="/file" download>Gets</a>
    <p></p>`,
  '/file': () => new Response('x', { headers: { 'content-disposition': 'attachment', 'content-type': 'application/pdf' } }),
  '/last': `<h1> Book  a table </h1><p>Times</p><form><input type="date" name="day"><input type="text" name="off" disabled><input type="hidden" name="h">
    <textarea name="note"></textarea><select name="guests"><option>2</option></select><input type="submit" value="Send"></form>
    <div style="position:relative"><input type="tel" name="under"><div style="position:absolute;inset:0;background:#fff">x</div></div>
    <input name="tiny" style="width:1px;height:1px;border:0;padding:0">`,
})
afterAll(site.stop)
const canRun = await canLaunch()

const uncovered = (path: string) =>
  site.visit(path, async session => {
    const seen = await snapshot(session.page)
    return uncover(session, refOf(seen, 'button', 'See prices'))
  })

describe.skipIf(!canRun)('uncover', () => {
  test.each(['/closable', '/escape', '/second'])(
    '%s is got past',
    async path => expect(await uncovered(path)).toMatchObject({ stillCovered: false, barred: [], control: { name: 'See prices', field: false } }),
    40_000,
  )

  test.each(['/stays', '/veil'])(
    '%s stays',
    async path => {
      const found = await uncovered(path)
      expect(found).toMatchObject({ stillCovered: true, barred: [] })
      expect(found.unsure).toBeUndefined()
    },
    40_000,
  )

  test('a barred button is never pressed, and says whether it asks for data', async () => {
    expect(await uncovered('/barred')).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe', asksData: false }] })
    expect(await uncovered('/asks')).toMatchObject({ stillCovered: true, barred: [{ name: 'Subscribe', asksData: true }] })
  }, 60_000)

  test('a button whose request is refused is barred', async () => {
    site.served.length = 0
    expect(await uncovered('/sends')).toMatchObject({ stillCovered: true, barred: [{ name: 'Fine' }] })
    expect(site.served.filter(line => line.startsWith('POST '))).toEqual([])
  }, 40_000)

  test.each(['/frame', '/clickable', '/link-only', '/held'])('%s can’t be proven', async path => expect((await uncovered(path)).unsure).toBe(true), 40_000)

  test('a page that goes elsewhere proves nothing', async () => {
    expect(await uncovered('/navigates')).toMatchObject({ stillCovered: false, unsure: true })
  }, 40_000)

  test('a holder’s pseudo-element with nothing else to press stays', async () => {
    const found = await uncovered('/holder')
    expect(found).toMatchObject({ stillCovered: true, barred: [] })
    expect(found.unsure).toBeUndefined()
  }, 40_000)
})

const quiet: PressEffects = {
  address: false,
  text: false,
  tree: false,
  request: false,
  dialog: false,
  popup: false,
  download: false,
  away: false,
  refused: false,
  loading: false,
}

describe.skipIf(!canRun)('pressEffects', () => {
  const pressed = (name: string, role = 'button') =>
    site.visit('/press', async session => {
      const seen = await snapshot(session.page)
      return pressEffects(session, seen, refOf(seen, role, name))
    })

  test('a button that does nothing', async () => expect(await pressed('Noop')).toEqual(quiet), 30_000)

  test.each<[string, keyof PressEffects, string]>([
    ['Writes', 'text', 'button'],
    ['Alerts', 'dialog', 'button'],
    ['Pops', 'popup', 'button'],
    ['Mails', 'away', 'button'],
    ['Asks', 'request', 'button'],
    ['Posts', 'refused', 'button'],
    ['Gets', 'download', 'link'],
  ])('%s shows as %s', async (name, effect, role) => expect((await pressed(name, role))![effect]).toBe(true), 30_000)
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
