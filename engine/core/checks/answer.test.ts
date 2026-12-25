// What an answer's status and headers come to (`answerOf`), and which of them hosts are known to refuse a client with.
import { describe, expect, test } from 'bun:test'
import { answerOf, challengeMarked, knownRefusal, refused, turnedAway, unreadReason } from './index.ts'

const headers = (given: Record<string, string> = {}) => new Headers(given)
const narrow = (status: number, given?: Record<string, string>) => answerOf(status, headers(given))
const wide = (status: number, given?: Record<string, string>) => answerOf(status, headers(given), { wide: true })

describe('answerOf', () => {
  test.each([401, 403, 429, 454, 455, 466])('%i is a refusal on every page', status => {
    expect([narrow(status), wide(status)]).toEqual(['refused', 'refused'])
  })

  test.each([405, 406])("%i is the page's own answer on an inner page, a refusal on the home page", status => {
    expect([narrow(status), wide(status)]).toEqual(['page', 'refused'])
  })

  test.each([400, 402, 422, 451])('%i is an error the site answers with, not a refusal, the home page included', status => {
    expect([narrow(status), wide(status)]).toEqual(['page', 'page'])
  })

  test.each([404, 410])('%i is a page that is not there, on any page', status => {
    expect([narrow(status), wide(status)]).toEqual(['missing', 'missing'])
  })

  test.each([0, 500, 502, 503])('%i is a server that did not serve', status => {
    expect([narrow(status), wide(status)]).toEqual(['unavailable', 'unavailable'])
  })

  test("a number over 599 is the site's own answer, never a refusal without a source", () => {
    expect([narrow(600), wide(600), narrow(999), wide(999)]).toEqual(['page', 'page', 'page', 'page'])
  })

  test('an answered page is a page', () => {
    expect([narrow(200), wide(200), wide(202), wide(301)]).toEqual(['page', 'page', 'page', 'page'])
  })

  test.each([
    [202, { 'x-amzn-waf-action': 'challenge' }],
    [405, { 'x-amzn-waf-action': 'captcha' }],
    [200, { 'cf-mitigated': 'challenge' }],
    [503, { 'x-vercel-mitigated': 'challenge' }],
  ] as const)("%i marked as a firewall's challenge is a refusal on any page, asked once more", (status, marked) => {
    expect(narrow(status, marked)).toBe('refused')
    expect(challengeMarked(headers(marked))).toBe(true)
    expect(turnedAway({ status, headers: headers(marked) })).toBe(true)
  })

  test("the guard's own refusal is never the host's", () => {
    const marked = { 'x-standards-refused': '1' }
    expect([narrow(403, marked), wide(403, marked)]).toEqual(['guarded', 'guarded'])
    expect([refused(403, headers(marked)), knownRefusal(403, headers(marked))]).toEqual([false, false])
  })

  test('a plain refusal is final: only a 429 and a marked challenge are asked again', () => {
    expect([403, 466, 429].map(status => turnedAway({ status, headers: headers() }))).toEqual([false, false, true])
  })
})

test('knownRefusal takes 405 and 406 for a refusal only where the rule is wide, and no other 4xx', () => {
  expect([405, 406].map(status => [knownRefusal(status), knownRefusal(status, undefined, true)])).toEqual([
    [false, true],
    [false, true],
  ])
  expect([400, 402, 451, 503].map(status => knownRefusal(status, undefined, true))).toEqual([false, false, false, false])
})

test('a home page that was not read is refused only by a refusal, else unavailable; the guard gives no reason', () => {
  const why = (status: number, given?: Record<string, string>) => unreadReason({ status, headers: headers(given) }).reason
  expect([401, 403, 405, 466].map(status => why(status))).toEqual(['refused', 'refused', 'refused', 'refused'])
  expect([0, 400, 402, 404, 410, 451, 503, 999].map(status => why(status))).toEqual(Array(8).fill('unavailable'))
  expect([why(200), why(403, { 'x-standards-refused': '1' })]).toEqual([undefined, undefined])
})
