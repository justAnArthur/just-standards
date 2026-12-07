import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import cookieFlags, { cookieProblems, parseCookie, roleOf, sessionLike } from './check.ts'

const page = (body = '') => html('<title>Acme</title>', body)
const setting =
  (body: string, ...cookies: string[]) =>
  () => {
    const headers = new Headers({ 'content-type': 'text/html' })
    for (const cookie of cookies) headers.append('set-cookie', cookie)
    return new Response(page(body), { headers })
  }
const redirecting =
  (to: string, ...cookies: string[]) =>
  () => {
    const headers = new Headers({ location: to })
    for (const cookie of cookies) headers.append('set-cookie', cookie)
    return new Response(null, { status: 307, headers })
  }
const JWT = [{ alg: 'HS256' }, { sub: '1' }]
  .map(part => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .concat('c2lnbmF0dXJl')
  .join('.')

const good = site({
  '/': setting('', 'NEXT_LOCALE=sk; Path=/; Secure; SameSite=Lax', 'old=; Max-Age=0; Path=/'),
  '/login': setting('', 'payload-token=x; Path=/; Secure; HttpOnly; SameSite=Strict'),
})
const bad = site({
  '/': setting('', 'NEXT_LOCALE=sk; Path=/; SameSite=lax'),
  '/account': setting('', 'sessionid=abc; Path=/; Secure; SameSite=Lax', 'track=1; Secure; SameSite=None'),
})
const none = site({ '/': page() })
// the home page sets nothing; an inner page sets an unflagged cookie
const inner = site({ '/': page('<a href="/fleet">Fleet</a>'), '/fleet': setting('', 'fleet_filter=suv; Path=/') }, ['/'])
// `/` redirects to `/sk`, setting the locale cookie on the hop; the page it lands on sets nothing
const hop = site({ '/': redirecting('/sk', 'NEXT_LOCALE=sk; Path=/'), '/sk': page() }, ['/sk'])
// the session cookie renamed to something innocent, with a JWT in it, set on the login page the home page links to
const renamed = site({ '/': page('<a href="/prihlasenie">Prihlásiť sa</a>'), '/prihlasenie': setting('', `u=${JWT}; Path=/; Secure; SameSite=Lax`) }, ['/'])
afterAll(() => [good, bad, none, inner, hop, renamed].forEach(s => s.server.stop(true)))

describe('the rules', () => {
  test('parses the attributes, case-insensitively', () => {
    expect(parseCookie('a=b=c; secure; HTTPONLY; samesite=None; Path=/')).toMatchObject({
      name: 'a',
      value: 'b=c',
      secure: true,
      httpOnly: true,
      sameSite: 'none',
      path: '/',
    })
    expect(parseCookie('a=; Expires=Thu, 01 Jan 1970 00:00:00 GMT').deleting).toBe(true)
  })
  test('the role: a session by name or by a token value; CSRF tokens are not sessions', () => {
    expect(['sessionid', 'PHPSESSID', 'auth_token', 'sid', 'connect.sid', 'wordpress_logged_in_1'].every(name => sessionLike(name))).toBe(true)
    expect(['NEXT_LOCALE', 'csrftoken', 'XSRF-TOKEN', 'theme'].some(name => sessionLike(name))).toBe(false)
    expect(roleOf(parseCookie(`u=${JWT}`))).toBe('session')
    expect(cookieProblems(parseCookie('x=1; SameSite=None'))).toEqual(['Secure', 'Secure (SameSite=None requires it)'])
    expect(cookieProblems(parseCookie('sid=1; Secure; HttpOnly; SameSite=None'))).toEqual([expect.stringContaining('SameSite Lax or Strict')])
    expect(cookieProblems(parseCookie('__Host-id=1; Secure; SameSite=Lax; Domain=acme.test; Path=/'))).toEqual([expect.stringContaining('__Host-')])
  })
})

test('flagged cookies pass; a deleting Set-Cookie is ignored', async () => {
  const outcome = await cookieFlags(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('2 cookies (NEXT_LOCALE, payload-token (session))')
})

test('a missing Secure, SameSite or session HttpOnly fails, naming the page', async () => {
  const outcome = await cookieFlags(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('NEXT_LOCALE (set on /) lacks Secure')
  expect(outcome.evidence).toContain('sessionid (set on /account) lacks HttpOnly')
  expect(outcome.evidence).not.toContain('track')
})

test('no cookies anywhere pass, saying how much was read', async () => {
  expect((await cookieFlags(none.ctx())).evidence).toStartWith('no cookies set on 1 pages, redirect hops included')
})

test('junk: a clean home page while an inner page sets an unflagged cookie fails', async () => {
  const outcome = await cookieFlags(inner.ctx())
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('fleet_filter (set on /fleet) lacks Secure, SameSite') })
})

test('junk: a cookie set only on a redirect hop fails', async () => {
  const outcome = await cookieFlags(hop.ctx())
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('NEXT_LOCALE (set on /) lacks Secure, SameSite') })
})

test('junk: a session cookie renamed so no name rule matches, on the login page, still needs HttpOnly', async () => {
  const outcome = await cookieFlags(renamed.ctx())
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('u (set on /prihlasenie) lacks HttpOnly') })
})
