import { afterAll, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import securityTxt from './check.ts'

/** Each server answers its file at /.well-known/security.txt; `{url}` becomes the file's own URL. */
const FILES: Record<string, string | { body: string; status?: number; type?: string }> = {
  valid: 'Contact: mailto:security@acme.test\r\nexpires: 2027-06-01T00:00:00.000Z\r\nCanonical: {url}\r\n',
  expired: 'Contact: https://acme.test/security\nExpires: 2026-01-01T00:00:00Z\nCanonical: {url}\n',
  soft404: { body: '<!doctype html><title>Acme</title>', type: 'text/html' },
  nocontact: '# security\nExpires: 2027-01-01T00:00:00Z\nCanonical: {url}\n',
  missing: { body: 'nope', status: 404 },
  // a firewall refusing the checker: the file wasn't read, so nothing is known about it
  refused: { body: 'Access denied', status: 403 },
  // the cheapest file that passed before: a word for a contact, an expiry decades away
  junk: 'Contact: x\nExpires: 2099-01-01T00:00:00Z\n',
  // Canonical is optional, and a phone number is a contact
  plain: 'Contact: tel:+421 2 1234 5678\nExpires: 2027-06-01T00:00:00Z\n',
  copied: 'Contact: mailto:security@other.test\nExpires: 2027-06-01T00:00:00Z\nCanonical: https://other.test/.well-known/security.txt\n',
}
const servers = Object.entries(FILES).map(([, file]) =>
  Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname !== '/.well-known/security.txt') return new Response('nope', { status: 404 })
      if (typeof file === 'string') return new Response(file.replace('{url}', url.href))
      return new Response(file.body, { status: file.status ?? 200, headers: file.type ? { 'content-type': file.type } : {} })
    },
  }),
)
afterAll(() => {
  for (const server of servers) server.stop(true)
})
const now = new Date('2026-11-21T00:00:00Z')
const index = (name: string) => Object.keys(FILES).indexOf(name)
// served under a subpath: the file is still looked up at the origin
const check = (name: string) =>
  securityTxt({ asset: { id: 'site', kind: 'website', url: `http://localhost:${servers[index(name)]?.port}/docs/` } } as Context, now)
const url = (name: string) => `http://localhost:${servers[index(name)]?.port}/.well-known/security.txt`

test('a contact, an expiry within a year and its own canonical pass', async () => {
  expect(await check('valid')).toEqual({ state: 'pass', evidence: `${url('valid')}: Contact mailto:security@acme.test, Expires 2027-06-01T00:00:00.000Z` })
})

test('an expired file, an HTML soft 404, a missing contact and a 404 fail', async () => {
  expect((await check('expired')).evidence).toBe(`${url('expired')}: it expired on 2026-01-01T00:00:00Z`)
  expect((await check('soft404')).evidence).toBe(`${url('soft404')} answers HTML (text/html), not a security.txt`)
  expect((await check('nocontact')).evidence).toBe(`${url('nocontact')}: no Contact: field`)
  expect(await check('missing')).toEqual({ state: 'fail', evidence: `${url('missing')} answered 404` })
})

test('junk: "Contact: x" and "Expires: 2099-01-01" fail on both', async () => {
  const outcome = await check('junk')
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('Contact "x" is not a mailto: address, a tel: number or an https: URL')
  expect(outcome.evidence).toContain('Expires 2099-01-01T00:00:00Z is more than a year ahead')
})

test('a tel: contact without a Canonical passes: the RFC requires neither an e-mail nor a Canonical', async () => {
  expect(await check('plain')).toEqual({ state: 'pass', evidence: `${url('plain')}: Contact tel:+421 2 1234 5678, Expires 2027-06-01T00:00:00Z` })
})

test("junk: another site's file copied, canonical and all, fails", async () => {
  expect((await check('copied')).evidence).toContain('Canonical https://other.test/.well-known/security.txt is not')
})

test("a refusal of the checker is couldn't measure, not a missing file", async () => {
  expect(await check('refused')).toMatchObject({ state: 'error', evidence: expect.stringContaining('answered 403') })
})
