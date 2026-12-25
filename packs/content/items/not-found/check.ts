import type { Context, Outcome } from 'just-standards/sdk'
import { type Answer, askUnknown } from '../../unknown.ts'

/**
 * What's wrong with the status of one unknown URL, or undefined. Google's crawlers treat every 4xx but 429 as "this
 * page doesn't exist", so any of them meets the item; 404 (or 410) is the precise one and the evidence says so. A
 * refusal (401, 403…) never gets here: it says nothing of the page (`askUnknown`).
 */
export function statusProblem({ url, status, final }: Answer): string | undefined {
  const where = final ? ` (redirected to ${final})` : ''
  if (status >= 200 && status < 300) return `${url} answered ${status}${where}: a soft 404, so crawlers index a page that isn't there`
  if (status >= 500) return `${url} answered ${status}${where}: a server error, which reads as an outage, expected 404`
  if (status < 400) return `${url} answered ${status}${where}, expected 404`
}

/** Unknown URLs, one to four segments deep, answer a client error (404), never 200 or a server error. */
export default async function notFound({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const answers = await askUnknown(asset.url)
  if (!Array.isArray(answers)) return { state: 'error', ...(answers.reason ? { reason: answers.reason } : {}), evidence: answers.error }
  const problems = answers.flatMap(answer => statusProblem(answer) ?? [])
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  const other = answers.filter(answer => answer.status !== 404 && answer.status !== 410)
  const note = other.length
    ? `; ${other.map(answer => `${answer.url} answers ${answer.status}`).join(', ')}, which crawlers treat as missing too, though 404 says it precisely`
    : ''
  return {
    state: 'pass',
    evidence: `${answers.map(answer => answer.url).join(' and ')} answer ${[...new Set(answers.map(answer => answer.status))].join(' and ')}${note}`,
  }
}
