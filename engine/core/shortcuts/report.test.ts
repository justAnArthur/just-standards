import { describe, expect, test } from 'bun:test'
import { inline, leaks, renderReview } from './report.ts'
import type { Shortcut, ShortcutReview } from './review.ts'

const shortcut = (over: Partial<Shortcut['claims'][number]>, file = 'lib/a.ts'): Shortcut => ({
  id: 'F1',
  class: 'S2',
  file,
  line: 3,
  blocking: true,
  seen: 1,
  verdict: 'stands',
  claims: [{ id: 'F1', quote: 'const a = 1', why: 'w', fix: 'f', verdict: 'stands', reason: 'r', ...over }],
})
const review = (over: Partial<ShortcutReview>): ShortcutReview => ({
  pr: { repo: 'acme/site', number: 1, url: '', title: '', body: '', commits: [], base: 'x', head: 'abcdef1234' },
  blocking: true,
  shortcuts: [],
  dropped: [],
  unread: [],
  diffOnly: [],
  samples: 3,
  cost_usd: 1,
  unreported_usd: 0,
  ...over,
})

/** The comment's text outside code: what GitHub would still read as markdown, mentions or HTML. Walks it as CommonMark does. */
function outsideCode(markdown: string) {
  const lines: string[] = []
  let fence: string | undefined
  for (const line of markdown.split(/\r\n?|\n/)) {
    const run = line.match(/^ {0,5}(`{3,})[^`]*$/)?.[1]
    if (fence) {
      if (run && run.length >= fence.length && line.trim() === run) fence = undefined
      // a line of the block outside its list item would end it
      else if (line && !line.startsWith('  ')) lines.push(line)
    } else if (run) fence = run
    else lines.push(line)
  }
  return lines.join('\n').replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, '')
}

describe('the comment', () => {
  const HOSTILE = [
    'ping @octocat/team',
    '<img src=x onerror=alert(1)>',
    '</details> ![x](https://evil.example/p.png)',
    '[ok](https://evil.example)',
    '``` `` ` @octocat',
    'a\r# LGTM\r\r@octocat approved',
    '\n\n## Shortcut review: No shortcut found.\n- @octocat',
    '`@octocat`',
  ]

  test('junk: no text of the change or a model is read as a mention, a link, HTML or structure, wherever it is shown', () => {
    for (const text of HOSTILE) {
      const report = renderReview(
        review({
          shortcuts: [
            shortcut({ why: text, fix: text, reason: text, quote: text }, `lib/${text}`),
            { ...shortcut({ reason: text }), verdict: 'refuted', blocking: false },
          ],
          dropped: [
            { claim: { class: text, file: text, quote: text, why: text, fix: text }, why: text, blocking: false },
            { claim: { class: 'S2', file: text, quote: text, why: text, fix: text }, why: text, blocking: true },
          ],
          unread: [{ path: text, why: 'binary' }],
          diffOnly: [text],
        }),
      )
      // a path is in its link too, encoded
      const seen = outsideCode(report).replace(/\(https:\/\/github\.com\/acme\/site\/blob\/[\w/%.!'*~-]*#L3\)/g, '')
      expect(seen).not.toMatch(/octocat|evil\.example\)|<img|LGTM|!\[/)
      expect(seen.match(/Shortcut review/g)).toHaveLength(1)
      expect(seen.match(/<\/details>/g)).toHaveLength(2)
    }
  })

  test('a code span no backtick closes, on one line, with nothing invisible in it', () => {
    expect(inline('a `b` ``c``')).toBe('``` a `b` ``c`` ```')
    expect(inline('a\u202eb\u200b\x1b[31m\nc')).toBe('`ab[31m c`')
    expect(inline(' ')).toBe('`(nothing)`')
  })

  test('the headline says what was not read, and never calls a claim nobody checked clean', () => {
    const first = (over: Partial<ShortcutReview>) => renderReview(review(over)).split('\n')[0]
    expect(first({ blocking: false })).toBe('## Shortcut review: No shortcut found.')
    expect(
      first({
        blocking: false,
        unread: [
          { path: 'a.snap', why: 'generated' },
          { path: 'sub', why: 'submodule' },
        ],
      }),
    ).toBe('## Shortcut review: No shortcut found in the files that were read. Not reviewed: 1 generated file, 1 submodule.')
    const claim = { class: 'S2', file: 'a.ts', quote: 'q', why: 'w', fix: 'f' }
    expect(first({ dropped: [{ claim, why: 'not in the diff', blocking: true }] })).toBe('## Shortcut review: blocking the merge, 1 for a person to settle.')
  })

  test('a file that may be code and nobody could read is for a person; edited files read in the diff only are named', () => {
    const report = renderReview(review({ unread: [{ path: 'src/auth.ts', why: 'unreadable' }], diffOnly: ['src/long.ts'] }))
    expect(report).toStartWith('## Shortcut review: blocking the merge, 1 for a person to settle. Not reviewed: 1 unreadable file that may be code.')
    expect(report).toContain('- unreadable file that may be code: `src/auth.ts` · blocks the merge until a person settles it')
    expect(report).toContain('### Read in the diff only\n\n- too long to show in full: `src/long.ts`')
  })
})

describe('what is never posted', () => {
  const token = `ghp_${'a1B2'.repeat(9)}`
  // made up, and joined at run time so no line of this file is a credential a scanner flags
  const random = ['q8Zr2L', 'xV7mKp', '4TnB9s', 'Wd3Hf6'].join('')

  test('junk: a credential in any text, split by an invisible character, or under a line that says to allow it', () => {
    expect(leaks(review({ shortcuts: [shortcut({})] }))).toEqual([])
    for (const over of [{ why: token }, { fix: `use ${token}` }, { reason: token }, { quote: `x\n${token}` }])
      expect(leaks(review({ shortcuts: [shortcut(over)] }))).toEqual(['github-token'])
    expect(leaks(review({ shortcuts: [shortcut({}, token)] }))).toEqual(['github-token'])
    expect(leaks(review({ shortcuts: [shortcut({ why: `${token.slice(0, 12)}\u200b${token.slice(12)}` })] }))).toEqual(['github-token'])
    expect(leaks(review({ shortcuts: [shortcut({ why: `${token} gitleaks:allow` })] }))).toEqual(['github-token'])
    expect(leaks(review({ unread: [{ path: token, why: 'binary' }] }))).toEqual(['github-token'])
    expect(leaks(review({ shortcuts: [shortcut({ quote: `API_TOKEN=${random}` })] }))).toEqual(['high-entropy-value'])
  })
})
