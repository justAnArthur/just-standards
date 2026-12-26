import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { click, refOf, testSite } from '../fixtures/harness.ts'
import { act, type Session, settle, snapshot } from './page.ts'

const forms: Record<string, string> = {
  post: '<form method="post"><button></button></form>',
  get: '<form><button></button></form>',
  // the button's own method, clicked on what is inside it, in a form whose fields hide its properties
  own: '<form><input name="elements"><input name="method"><button formmethod="POST"><span>Next</span></button></form>',
  framed: '<iframe src="/form/post" style="height: 1500px"></iframe>',
  // a script sends a POST form on a click that submits nothing
  scripted: '<form method="post" id="f"></form><button type="button" onclick="document.getElementById(\'f\').requestSubmit()"></button>',
}

const site = testSite({
  '/times.json': () => Response.json(['18:00', '19:30']),
  ...Object.fromEntries(Object.entries(forms).map(([name, form]) => [`/form/${name}`, `<h1>Form</h1><div style="height: 1200px"></div>${form}`])),
  // a script makes up the Enter of a search, then sends the form
  '/made-up': `<form action="/sent"><input type="search" name="q" id="s"></form><button type="button" onclick="
    const s = document.getElementById('s')
    s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    s.form.requestSubmit()
    s.form.submit()">Go</button>`,
})
afterAll(site.stop)

const canRun = await canLaunch()
const posts = () => site.served.filter(line => !/^(GET|HEAD) /.test(line))
const fenced = (session: Session) => session.refusedActions.length

describe.skipIf(!canRun)('no form is sent', () => {
  test('a booking reaches a chosen time with buttons of no type', async () => {
    site.served.length = 0
    await site.visit('/booking/index.html', async session => {
      const choose = async (option: string) => {
        const seen = await snapshot(session.page)
        const combobox = [...seen.refs.values()].find(element => element.role === 'combobox')!
        const acted = await act(session, seen, { tool: 'choose', ref: combobox.ref, option })
        await settle(session.page)
        return acted.result
      }
      expect(await choose('2 guests')).toBe('chosen')
      expect(await choose('9 guests')).toBe('refused: the list has no such option')
      await click(session, 'Tuesday', 'button')
      await click(session, '19:30', 'button')
      expect((await click(session, 'Send request', 'button')).result).toBe('refused: its name says "send"')
      expect(fenced(session)).toBe(0)
      await click(session, 'Confirm', 'button')
      expect(fenced(session)).toBe(1)
      expect((await snapshot(session.page)).shown).toContain('Chosen: 19:30 for 2 guests')
      expect(session.refused).toEqual([])
    })
    expect(site.served).toContain('GET /times.json?day=tue')
    expect(site.served.filter(line => !line.startsWith('GET ') || line.includes('/booking/send'))).toEqual([])
  }, 30_000)

  test('a "Sign up" link is followed to its form, which is not sent', async () => {
    await site.visit('/booking/shop.html', async session => {
      await click(session, 'Sign up')
      expect(session.page.url()).toBe(`${site.base}/booking/signup.html`)
      expect((await click(session, 'Sign up', 'button')).result).toBe('refused: its name says "sign up"')
    })
  }, 30_000)

  test('a button, or a link that leads nowhere, is refused by name', async () => {
    await site.visit('/booking/shop.html', async session => {
      expect((await click(session, 'Pay now')).result).toBe('refused: its name says "pay"')
      expect((await click(session, 'Log out', 'button')).result).toBe('refused: its name says "log out"')
    })
  }, 30_000)

  test("every way a page sends a form is fenced, a shadow root's and a search by POST too; a dialog's closes", async () => {
    site.served.length = 0
    await site.visit(
      '/booking/shop.html',
      async session => {
        expect((await click(session, 'Close notice', 'button')).result).toBe('clicked')
        expect(fenced(session)).toBe(0)
        for (const [n, name] of ['Show all', 'Ask for offers', 'Refresh widget'].entries()) {
          await click(session, name, 'button')
          expect(fenced(session), name).toBe(n + 1)
        }
        const seen = await snapshot(session.page)
        await act(session, seen, { tool: 'type', ref: refOf(seen, 'searchbox', 'Find'), text: 'goal' })
        await settle(session.page)
        expect(fenced(session)).toBe(4)
      },
      { goal: 'Find the goal' },
    )
    expect(site.served.filter(line => line.includes('signup'))).toEqual([])
  }, 30_000)

  test.each<[string, string]>([
    ['post', ''],
    ['get', ''],
    ['own', 'Next'],
    ['framed', ''],
    ['scripted', ''],
  ])(
    'a click on the submit button of /form/%s',
    async (page, name) => {
      site.served.length = 0
      await site.visit(`/form/${page}`, async session => {
        await click(session, name, 'button')
        expect(session.refusedActions).toMatchObject([{ by: 'fence', rule: 'form-submit' }])
      })
      expect(posts()).toEqual([])
    },
    30_000,
  )

  test('an Enter a script makes up lets no search through', async () => {
    site.served.length = 0
    await site.visit('/made-up', async session => {
      await click(session, 'Go', 'button')
      expect(fenced(session)).toBe(2)
    })
    expect(site.served.filter(line => line.includes('/sent'))).toEqual([])
  }, 30_000)
})
