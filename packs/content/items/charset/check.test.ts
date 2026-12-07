import { afterAll, expect, test } from 'bun:test'
import { site } from 'just-standards/sdk/testing/web'
import charset, { charsetProblem } from './check.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const padded = (meta: string) => `<!doctype html><html><head><script>${'x'.repeat(1200)}</script>${meta}</head><body>Požičovňa</body></html>`

test('UTF-8 in the header, or a <meta> early enough', () => {
  expect(charsetProblem('text/html; charset=utf-8', bytes(padded('')))).toBeUndefined()
  expect(charsetProblem('text/html', bytes('<html><head><meta charset="UTF-8"></head></html>'))).toBeUndefined()
  expect(charsetProblem('text/html', bytes('<meta http-equiv="Content-Type" content="text/html; charset=utf-8">'))).toBeUndefined()
})

test('no declaration, a late <meta>, another charset, or bytes that are not UTF-8 fail', () => {
  expect(charsetProblem('text/html', bytes('<html><body>x</body></html>'))).toBe('neither the Content-Type header nor a <meta charset> declares UTF-8')
  expect(charsetProblem('text/html', bytes(padded('<meta charset="utf-8">')))).toContain('after the first 1024 where browsers look for it')
  expect(charsetProblem('text/html; charset=windows-1250', bytes('<p>x</p>'))).toBe('the Content-Type header declares charset=windows-1250')
  expect(charsetProblem('text/html; charset=utf-8', bytes('<meta charset="iso-8859-2">'))).toBe(
    "<meta> declares charset iso-8859-2, against the header's utf-8",
  )
  expect(charsetProblem('text/html; charset=utf-8', new Uint8Array([60, 112, 62, 0xe8, 0x61, 60]))).toContain('not valid UTF-8')
})

const utf8 = (body: string) => () => new Response(`<meta charset="utf-8"><p>${body}</p>`, { headers: { 'content-type': 'text/html' } })
const s = site({ '/': utf8('Požičovňa'), '/cennik': utf8('Cenník') })
// the cheapest hack: <meta charset> on the home page only, an inner page served from an old template in Windows-1250
const junk = site(
  {
    '/': utf8('Požičovňa'),
    '/stare': () => new Response(new Uint8Array([60, 112, 62, 0x9e, 0x61, 60, 47, 112, 62]), { headers: { 'content-type': 'text/html' } }),
  },
  ['/', '/stare'],
)
const undeclared = site({ '/': utf8('Požičovňa'), '/o-nas': () => new Response('<p>O nás</p>', { headers: { 'content-type': 'text/html' } }) })
afterAll(() => [s, junk, undeclared].forEach(server => server.server.stop(true)))

test('every crawled page declaring UTF-8 passes', async () => {
  expect(await charset(s.ctx())).toEqual({ state: 'pass', evidence: expect.stringContaining('every page declares UTF-8') })
})

test('junk: UTF-8 declared on the home page only, an inner page in another encoding, fails', async () => {
  const outcome = await charset(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/stare: the bytes of the page are not valid UTF-8')
})

test('an inner page that declares nothing fails, named', async () => {
  expect(await charset(undeclared.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/o-nas: neither the Content-Type header') })
})
