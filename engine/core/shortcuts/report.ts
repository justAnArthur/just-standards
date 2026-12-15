import { fenced } from './prompts.ts'
import type { Shortcut, ShortcutReview } from './review.ts'
import { classOf } from './taxonomy.ts'

const nameOf = (id: string) => (id === 'H' ? 'house rule' : (classOf(id)?.name ?? id))

function item(s: Shortcut, repoUrl: string, head: string) {
  const where = s.line ? `${s.file}:${s.line}` : s.file
  const link = s.line ? `[${where}](${repoUrl}/blob/${head}/${s.file}#L${s.line})` : `\`${where}\``
  return [
    `- **${s.id} · ${s.class} ${nameOf(s.class)}**${s.blocking ? (s.verdict === 'unsure' ? ' · blocks the merge until a person settles it' : ' · blocks the merge') : ''} · ${link}${s.seen > 1 ? ` · found ${s.seen}×` : ''}`,
    `  ${s.why}`,
    `  ${fenced(s.quote).split('\n').join('\n  ')}`,
    `  Fix: ${s.fix}`,
    s.verdict === 'unsure' ? `  Unsettled: ${s.reason}` : `  Why it stands: ${s.reason}`,
  ].join('\n')
}

/** The review as a PR comment: what stands, what nobody could settle, and what was thrown out. */
export function renderReview(review: ShortcutReview) {
  const { pr } = review
  const repoUrl = `https://github.com/${pr.repo}`
  const stands = review.shortcuts.filter(s => s.verdict === 'stands')
  const unsure = review.shortcuts.filter(s => s.verdict === 'unsure')
  const refuted = review.shortcuts.filter(s => s.verdict === 'refuted')
  const head =
    stands.length === 0 && unsure.length === 0
      ? review.dropped.length
        ? `No shortcut stood; ${review.dropped.length} finding${review.dropped.length === 1 ? ' was' : 's were'} dropped for quoting what the change doesn't hold.`
        : 'No shortcut found.'
      : `${stands.length} shortcut${stands.length === 1 ? '' : 's'}${review.blocking ? ', blocking the merge' : ''}${unsure.length ? `; ${unsure.length} for a person to settle` : ''}.`
  return [
    `## Shortcut review: ${head}`,
    '',
    ...(stands.length ? ['### Stands', ...stands.map(s => item(s, repoUrl, pr.head)), ''] : []),
    ...(unsure.length ? ['### For a person to settle', ...unsure.map(s => item(s, repoUrl, pr.head)), ''] : []),
    ...(refuted.length
      ? [
          '<details><summary>Refuted (' + refuted.length + ')</summary>',
          '',
          ...refuted.map(s => `- ${s.id} ${s.class} ${s.file}${s.line ? `:${s.line}` : ''}: ${s.reason}`),
          '',
          '</details>',
          '',
        ]
      : []),
    ...(review.dropped.length
      ? [
          '<details><summary>Dropped before review (' + review.dropped.length + ')</summary>',
          '',
          ...review.dropped.map(d => `- ${d.claim.class} ${d.claim.file}: ${d.why}`),
          '',
          '</details>',
          '',
        ]
      : []),
    ...(review.generated.length ? [`Left out as generated: ${review.generated.map(path => `\`${path}\``).join(', ')}`, ''] : []),
    `<sub>${review.samples} finder samples and a refuter · $${review.cost_usd.toFixed(2)} · head ${pr.head.slice(0, 7)}</sub>`,
  ].join('\n')
}
