import { afterAll, describe, expect, test } from 'bun:test'
import { canLaunch } from '../../index.ts'
import { click, testSite } from '../fixtures/harness.ts'
import { mayOpen, rulesOf } from './robots.ts'

const may = (robots: string, path: string) => mayOpen(rulesOf(robots), new URL(path, 'https://acme.test/'))

describe('mayOpen', () => {
  test('nothing said lets everything, robots.txt always', () => {
    expect(may('', '/a')).toBe(true)
    expect(may('User-agent: *\nDisallow:', '/a')).toBe(true)
    expect(may('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true)
  })

  test('our own group counts alone, else *', () => {
    const robots = 'User-agent: *\nDisallow: /\n\nUser-agent: Just-Standards\nDisallow: /private'
    expect(may(robots, '/a')).toBe(true)
    expect(may(robots, '/private/x')).toBe(false)
    expect(may('User-agent: other\nDisallow: /a', '/a')).toBe(true)
    expect(may('User-agent: other\nUser-agent: *\nDisallow: /a', '/a')).toBe(false)
  })

  test('the longest match wins, Allow on a tie', () => {
    const robots = 'User-agent: *\nDisallow: /shop\nAllow: /shop/prices\nDisallow: /x\nAllow: /x'
    expect(may(robots, '/shop/cart')).toBe(false)
    expect(may(robots, '/shop/prices')).toBe(true)
    expect(may(robots, '/x')).toBe(true)
  })

  test('* and $, the query, and escapes', () => {
    expect(may('User-agent: *\nDisallow: /*.pdf$', '/a/b.pdf')).toBe(false)
    expect(may('User-agent: *\nDisallow: /*.pdf$', '/a/b.pdf?x=1')).toBe(true)
    expect(may('User-agent: *\nDisallow: /*?id=', '/p?id=2')).toBe(false)
    expect(may('User-agent: *\nDisallow: /a$', '/ab')).toBe(true)
    expect(may('User-agent: *\nDisallow: /cenník', '/cenn%C3%ADk')).toBe(false)
    expect(may('User-agent: *\nDisallow: /%7euser', '/~user')).toBe(false)
  })

  // the site writes this text, and nothing can interrupt what reads it
  test.each<[string, string]>([
    ['blanks, a comment and a line separator', `Disallow:${' '.repeat(20_000)}#\u2028x`],
    ['blanks inside a value', `Disallow: a${' '.repeat(200_000)}b`],
  ])(
    'a line of %s is read at once',
    (_, line) => {
      const robots = `User-agent: *\n${line}\nDisallow: /closed`
      expect(may(robots, '/closed')).toBe(false)
      expect(may(robots, '/open')).toBe(true)
    },
    1000,
  )
})

const site = testSite({
  '/start': '<a href="/closed">Prices</a><button type="button" onclick="location.href=\'/closed?js\'">Show</button><a href="/hop">Offers</a>',
  '/hop': () => Response.redirect(`${site.base}/closed?hop`, 302),
  '/closed': '<h1>Closed</h1>',
})
afterAll(site.stop)

const robots = 'User-agent: *\nDisallow: /closed'
const canRun = await canLaunch()

describe.skipIf(!canRun)('robots.txt is kept for the page', () => {
  test.each<[string, string, string]>([
    ['a link', 'Prices', 'link'],
    ['a script’s navigation', 'Show', 'button'],
    ['a redirect hop', 'Offers', 'link'],
  ])(
    '%s',
    async (_, name, role) => {
      site.served.length = 0
      await site.visit(
        '/start',
        async session => {
          expect(session.barredByRobots).toBe(false)
          await click(session, name, role)
          expect(session.barredByRobots).toBe(true)
          expect(session.refused.every(request => request.rule === 'robots')).toBe(true)
        },
        { robots },
      )
      expect(site.served.filter(line => line.includes('/closed'))).toEqual([])
    },
    30_000,
  )

  test('the start page is kept from too', async () => {
    site.served.length = 0
    await site.visit('/closed', async session => expect(session.barredByRobots).toBe(true), { robots })
    expect(site.served).toEqual([])
  }, 30_000)
})
