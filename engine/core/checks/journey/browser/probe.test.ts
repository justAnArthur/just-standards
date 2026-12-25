import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { refOf, testSite } from '../fixtures/harness.ts'
import { snapshot } from './page.ts'
import { lastPage, pressEffects } from './probe.ts'
import type { PressEffects } from '../run.ts'

const site = testSite({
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
      return (await pressEffects(session, seen, refOf(seen, role, name))).effects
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
