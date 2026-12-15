// The review as a PR comment. What the pull request or a model wrote is shown as code only: GitHub turns no mention, link,
// issue number, HTML or markdown in it into anything, and `leaks` refuses to post what looks like a credential.
import { credentialsIn } from '../secrets/index.ts'
import { fenced, type Unread } from './prompts.ts'
import { blocksUnread, type Dropped, type Shortcut, type ShortcutReview } from './review.ts'
import { classOf } from './taxonomy.ts'

/** The longest of one text a comment shows: GitHub takes 65,536 characters in all. */
const MAX_TEXT = 2_000
const cut = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text)
/** Lines end at `\n` only, and nothing invisible is left: a lone `\r` would end a line of the list item the text sits in. */
export const visible = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, '')

/** Someone else's text inside a line: one code span no backtick in it can close. */
export function inline(text: string) {
  const shown = cut(visible(text).replace(/\s+/g, ' ').trim()) || '(nothing)'
  const ticks = '`'.repeat(Math.max(0, ...[...shown.matchAll(/`+/g)].map(run => run[0].length)) + 1)
  return /^`|`$/.test(shown) ? `${ticks} ${shown} ${ticks}` : `${ticks}${shown}${ticks}`
}

const block = (text: string, indent: string) =>
  fenced(cut(visible(text)))
    .split('\n')
    .join(`\n${indent}`)
const nameOf = (id: string) => (id === 'H' ? 'house rule' : (classOf(id)?.name ?? 'no such class'))
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const at = (s: { file: string; line?: number }) => (s.line ? `${s.file}:${s.line}` : s.file)

function item(s: Shortcut, repoUrl: string, head: string) {
  // encoded whole, parentheses too: a path can't end the link it is in
  const path = s.file.split('/').map(part => encodeURIComponent(part).replace(/[()]/g, c => `%${c.charCodeAt(0).toString(16)}`))
  const where = s.line ? `[${inline(at(s))}](${repoUrl}/blob/${head}/${path.join('/')}#L${s.line})` : inline(s.file)
  return [
    `- **${s.id} · ${s.class} ${nameOf(s.class)}**${s.blocking ? (s.verdict === 'unsure' ? ' · blocks the merge until a person settles it' : ' · blocks the merge') : ''} · ${where}${s.seen > 1 ? ` · found ${s.seen}×` : ''}`,
    ...(s.kept ? [`  Unsettled: ${s.kept}.`] : []),
    ...s.claims.flatMap(claim => [
      '',
      `  ${s.claims.length > 1 ? `${claim.id}: ` : ''}${inline(claim.why)}`,
      '',
      `  ${block(claim.quote, '  ')}`,
      '',
      `  Fix: ${inline(claim.fix)}`,
      '',
      `  ${claim.verdict === 'stands' ? 'Why it stands' : claim.verdict === 'unsure' ? 'Unsettled' : 'Refuted'}: ${inline(claim.reason)}`,
    ]),
  ].join('\n')
}

const droppedItem = (d: Dropped) =>
  [
    `- **${classOf(d.claim.class) || d.claim.class === 'H' ? d.claim.class : inline(d.claim.class)} ${nameOf(d.claim.class)}**${d.blocking ? ' · blocks the merge until a person settles it' : ''} · ${inline(d.claim.file)}`,
    '',
    `  Not checked: ${inline(d.why)}`,
    '',
    `  ${inline(d.claim.why)}`,
    '',
    `  ${block(d.claim.quote, '  ')}`,
  ].join('\n')

const KINDS: Record<Unread['why'], [string, string]> = {
  lockfile: ['lockfile', 'lockfiles'],
  generated: ['generated file', 'generated files'],
  binary: ['binary file', 'binary files'],
  unreadable: ['unreadable file that may be code', 'unreadable files that may be code'],
  submodule: ['submodule', 'submodules'],
}

/** What the review came to, in a line: never clean without saying what nobody read. */
function headline(review: ShortcutReview) {
  const of = (verdict: Shortcut['verdict']) => review.shortcuts.filter(s => s.verdict === verdict).length
  const unchecked = review.dropped.filter(d => d.blocking).length
  const forPerson = of('unsure') + unchecked + review.unread.filter(blocksUnread).length
  const other = review.dropped.length - unchecked
  const found = [
    of('stands') || !forPerson
      ? of('stands')
        ? count(of('stands'), 'shortcut')
        : review.unread.length
          ? 'No shortcut found in the files that were read'
          : 'No shortcut found'
      : '',
    review.blocking ? 'blocking the merge' : '',
    forPerson ? `${forPerson} for a person to settle` : '',
    other ? `${count(other, 'finding')} dropped unchecked` : '',
  ].filter(Boolean)
  const unread = (Object.keys(KINDS) as Unread['why'][]).flatMap(why => {
    const n = review.unread.filter(file => file.why === why).length
    return n ? [count(n, ...KINDS[why])] : []
  })
  return `${found.join(', ')}.${unread.length ? ` Not reviewed: ${unread.join(', ')}.` : ''}`
}

const section = (title: string, items: string[]) => (items.length ? [`### ${title}`, '', ...items, ''] : [])
const folded = (title: string, items: string[]) =>
  items.length ? [`<details><summary>${title} (${items.length})</summary>`, '', ...items, '', '</details>', ''] : []

/** The review as a PR comment: what stands, what nobody could settle, what was thrown out, what nobody read, and what was read in part. */
export function renderReview(review: ShortcutReview) {
  const { pr } = review
  const items = (verdict: Shortcut['verdict']) =>
    review.shortcuts.filter(s => s.verdict === verdict).map(s => item(s, `https://github.com/${pr.repo}`, pr.head))
  return [
    `## Shortcut review: ${headline(review)}`,
    '',
    ...section('Stands', items('stands')),
    ...section('For a person to settle', [...items('unsure'), ...review.dropped.filter(d => d.blocking).map(droppedItem)]),
    ...section(
      'Not reviewed',
      review.unread.map(file => `- ${KINDS[file.why][0]}: ${inline(file.path)}${blocksUnread(file) ? ' · blocks the merge until a person settles it' : ''}`),
    ),
    ...section(
      'Read in the diff only',
      review.diffOnly.map(path => `- too long to show in full: ${inline(path)}`),
    ),
    ...folded('Refuted', items('refuted')),
    ...folded('Dropped before review', review.dropped.filter(d => !d.blocking).map(droppedItem)),
    `<sub>${count(review.samples, 'finder sample')} and one refuter · $${review.cost_usd.toFixed(2)} · head ${pr.head.slice(0, 7)}</sub>`,
  ].join('\n')
}

/**
 * The kinds of credential a review seems to hold, by rule id, never the value: in its texts as written, and in the
 * comment made of them (what is invisible in a text is gone there). One in a shape nobody publishes isn't seen.
 */
export function leaks(review: ShortcutReview) {
  const texts = [
    ...review.shortcuts.flatMap(s => [s.file, ...s.claims.flatMap(c => [c.quote, c.why, c.fix, c.reason])]),
    ...review.dropped.flatMap(d => [d.claim.class, d.claim.file, d.claim.quote, d.claim.why, d.claim.fix, d.why]),
    ...review.unread.map(file => file.path),
    ...review.diffOnly,
    renderReview(review),
  ]
  return [...new Set(texts.flatMap(text => text.split(/\r\n?|\n/)).flatMap(line => credentialsIn(line, true)))]
}
