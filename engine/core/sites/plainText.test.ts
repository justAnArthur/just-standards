import { describe, expect, test } from 'bun:test'
import { refusedChange, refusedText } from 'just-standards/sites'
import cases from './plain-cases.json' with { type: 'json' }

const pathOf = (store: string) => (store ? `pages/1/${store}/title.txt` : 'pages/1/title.txt')
const long = (text: string) => (text === 'BOOK' ? 'x'.repeat(1001) : text)

describe('a change', () => {
  for (const [what, store, before, after] of cases.refused as [string, string, string, string][])
    test(`can't bring ${what}, nor can taking one back`, () => {
      expect(refusedChange(pathOf(store), before, long(after))).toBeDefined()
      expect(refusedChange(pathOf(store), long(after), before)).toBeDefined()
    })
  for (const [what, store, before, after] of cases.allowed as [string, string, string, string][])
    test(`can bring ${what}, and be taken back`, () => {
      expect(refusedChange(pathOf(store), before, after)).toBeUndefined()
      expect(refusedChange(pathOf(store), after, before)).toBeUndefined()
      expect([refusedText(pathOf(store), before), refusedText(pathOf(store), after)]).toEqual([undefined, undefined])
    })
})

test('says why as data: every different sign, by its number, and the sign itself only where it shows something', () => {
  const at = 'pages/12/title.txt'
  const signs = (text: string) => {
    const refusal = refusedText(at, text)
    return refusal?.why === 'sign' ? refusal.signs : refusal
  }
  expect(signs('a <b>')).toEqual([
    { code: 'U+003C', sign: '<' },
    { code: 'U+003E', sign: '>' },
  ])
  // in the order of the text, each once, of all its words
  expect(signs('b=c <d> e=f \u202e[g] "h"')).toEqual([
    { code: 'U+003D', sign: '=' },
    { code: 'U+003C', sign: '<' },
    { code: 'U+003E', sign: '>' },
    { code: 'U+202E' },
    { code: 'U+005B', sign: '[' },
    { code: 'U+005D', sign: ']' },
    { code: 'U+0022', sign: '"' },
  ])
  for (const [hidden, code] of [
    ['\u202e', 'U+202E'],
    ['\u0000', 'U+0000'],
    ['\n', 'U+000A'],
    ['\ufe0f', 'U+FE0F'],
    ['\u3164', 'U+3164'],
    ['\u2800', 'U+2800'],
    ['\ufffc', 'U+FFFC'],
    ['\u{e0041}', 'U+E0041'],
    ['\u{1d159}', 'U+1D159'],
    ['\u{13443}', 'U+13443'],
  ] as const)
    expect(signs(`a${hidden}b`)).toEqual([{ code }])
  expect(signs('%5= %a')).toEqual([
    { code: 'U+0025', sign: '%' },
    { code: 'U+003D', sign: '=' },
  ])
  const percent = [{ code: 'U+0025', sign: '%' }]
  for (const text of ['100%ige', '%5', '20%30%', '%%a%%']) expect(signs(text)).toEqual(percent)
  for (const text of ['50 %', '50%', '20%-off', '(50%)', '5%, 6%.']) expect(signs(text)).toBeUndefined()

  expect(refusedText(at, 'x'.repeat(1001))).toEqual({ why: 'long', most: 1000 })
  expect(refusedChange(at, 'a \\', 'c')).toEqual({ why: 'sign', signs: [{ code: 'U+005C', sign: '\\' }], of: 'before' })
  expect(refusedChange(at, 'c', 'a = b')).toEqual({ why: 'sign', signs: [{ code: 'U+003D', sign: '=' }], of: 'after' })
  expect(refusedChange(at, 'Rent &amp; repair', "It's repair")).toEqual({ why: 'kept', had: ['&amp;'], has: ["'"] })
  // an address stays as it is, whatever is in it
  const odd = 'https://a.test/\u202ex\ny'
  expect(refusedChange(at, `See ${odd}`, 'See')).toEqual({ why: 'kept', had: [odd], has: [] })
  expect(refusedChange(at, `See ${odd}`, `Look ${odd}`)).toBeUndefined()
})

test("the folder of a path says whose names count, and a thing's number is no folder", () => {
  const name = '%%sitename%%'
  for (const path of ['pages/12/yoast/title.txt', 'home/0/yoast/title.txt']) expect(refusedChange(path, 'Old', name)).toBeUndefined()
  for (const path of ['pages/12/title.txt', 'home/0/norma/title.txt']) expect(refusedChange(path, 'Old', name)).toMatchObject({ why: 'sign', of: 'after' })
  expect(refusedChange('pages/12/title.txt', 'Old', 'New')).toBeUndefined()
})

test('a path the plugin has none of is refused as that, and the text there not judged', () => {
  const known = [
    ...['pages/1/title.txt', 'posts/999999999999/title.txt', 'pictures/7/alt.txt', 'home/0/norma/title.txt', 'authors/1/yoast/description.txt'],
    ...[
      'authors/1/norma/sharing-title.txt',
      'products/3/rank-math/sharing-description.txt',
      'product-categories/4/yoast/title.txt',
      'tags/5/yoast/sharing-title.txt',
    ],
  ]
  for (const path of known) expect([path, refusedText(path, 'a')]).toEqual([path, undefined])
  for (const path of [
    ...['', 'title.txt', 'pages/1/content.html', 'pages/x/title.txt', 'pages/01/title.txt', 'pages/1000000000000/title.txt', 'pages/1/a/b/title.txt'],
    ...['../pages/1/title.txt', '/pages/1/title.txt', 'pages/1/title.txt\n', 'pages/1/title.txt/', 'PAGES/1/title.txt', 'pages/\u0661/title.txt'],
    ...['pages/1/aioseo/title.txt', 'pages/1/constructor/title.txt', 'pages/1/__proto__/title.txt', 'constructor/1/title.txt', 'nonsense/1/title.txt'],
    ...['pages/1/yoast/nonsense.txt', 'pages/1/nonsense.txt', 'pages/1/alt.txt', 'pictures/1/yoast/title.txt', 'pictures/1/title.txt', 'products/1/title.txt'],
    ...['home/1/norma/title.txt', 'home/0/title.txt', 'categories/1/title.txt', 'authors/1/yoast/sharing-title.txt'],
  ]) {
    expect([path, refusedText(path, '#post_title')]).toEqual([path, { why: 'path' }])
    expect(refusedChange(path, 'a <b>', 'b')).toEqual({ why: 'path' })
  }
})

test('half a surrogate pair is refused wherever it is: stored or signed, the text would be another', () => {
  const at = 'pages/1/title.txt'
  for (const [text, code] of [
    ['https://a.b/\ud800 x', 'U+D800'],
    ['a@\udc00', 'U+DC00'],
    ['\udfff', 'U+DFFF'],
    ['\udeb2\ud83d', 'U+DEB2'],
  ] as const) {
    expect(refusedText(at, text)).toMatchObject({ why: 'sign', signs: expect.arrayContaining([{ code }]) })
    expect(refusedChange(at, text, `${text} y`)).toMatchObject({ why: 'sign', of: 'before' })
  }
  expect(refusedText(at, 'a \ud83d\udeb2')).toBeUndefined()
})

test('a sign beside an at sign makes an address, but for a line break', () => {
  const at = 'pages/1/title.txt'
  for (const beside of ['\r', '\u2028', '\u2029']) expect(refusedChange(at, 'Old', `a@${beside}`)).toMatchObject({ why: 'kept' })
  expect(refusedChange(at, 'Old', 'a@\n')).toMatchObject({ why: 'sign' })
})

test('a book is refused without being taken apart', () => {
  const book = '<'.repeat(20_000_000)
  const started = performance.now()
  expect(refusedText('pages/1/title.txt', book)).toEqual({ why: 'long', most: 1000 })
  expect(performance.now() - started).toBeLessThan(50)
  // counted in characters, not in units
  expect(refusedText('pages/1/title.txt', '🚲'.repeat(1000))).toBeUndefined()
  expect(refusedText('pages/1/title.txt', '🚲'.repeat(1001))).toEqual({ why: 'long', most: 1000 })
})

test('whatever a change is made of, one that is let through has no sign that could begin or end anything, but those there were', () => {
  let seed = 11
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  const signs = [...'<>[]{}\\`"\'&=%/;#()\n\t', '&lt;', '&#60;', '//', 'www.', '%%', '%title%', '%%title%%', 'a', 'b ', ' ', 'é', '🚲', '\u00a0', '\u202e']
  const some = () => Array.from({ length: random(9) }, () => signs[random(signs.length)]).join('')
  const counted = (text: string) =>
    [...text]
      .filter(char => '<>[]{}\\`"\'&=\n\t\u202e'.includes(char))
      .sort()
      .join('')
  let through = 0
  for (let i = 0; i < 200_000; i++) {
    const [before, after] = [some(), some()]
    if (refusedChange(pathOf(['', 'yoast', 'rank-math', 'norma'][random(4)]!), before, after)) continue
    through++
    if (counted(before) !== counted(after)) throw new Error(`let through: ${JSON.stringify([before, after])}`)
  }
  expect(through).toBeGreaterThan(500)
})
