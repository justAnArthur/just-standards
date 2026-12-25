import { type Context, get, type Outcome, sameUrl } from 'just-standards/sdk'
import { answerOf, refusalAt } from 'just-standards/sdk/firewall'

/** RFC 9116 §2.5.5: an Expires less than a year ahead, so a forgotten file goes stale instead of lying for decades. */
const MAX_DAYS = 366
const DAY = 86_400_000

/** RFC 9116 §3: the file lives at the origin, whatever path the site is served under. */
export const securityTxtUrl = (url: string) => new URL('/.well-known/security.txt', url).href

/** The values of one field, by name, case-insensitively. */
const fields = (text: string, name: string) => [...text.matchAll(new RegExp(`^${name}:[ \\t]*(.+?)\\s*$`, 'gim'))].map(match => match[1] as string)

/** A contact a reporter can use (RFC 9116 §2.5.3): a mailto: address, a tel: number or an https: page. */
const reachable = (contact: string) =>
  /^mailto:[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(contact) || /^tel:\+?[\d\s().-]{6,}$/i.test(contact) || /^https:\/\/[^\s/]+\.[a-z]{2,}/i.test(contact)

/**
 * `/.well-known/security.txt` answers 200 as text, with every Contact a mailto:, tel: or https: URI, an Expires ahead
 * but within a year, and, when it has a Canonical (optional, RFC 9116 §2.5.2), one that names the URL it was fetched from.
 */
export default async function securityTxt({ asset }: Context, now = new Date()): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const url = securityTxtUrl(asset.url)
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { state: 'error', evidence: `${url} did not respond (${(error as Error).message})` }
  }
  const text = await response.text()
  const refused = await refusalAt(response, url, asset.url)
  if (refused) return { state: 'error', reason: 'refused', evidence: `${url}: ${refused}` }
  if (answerOf(response.status, response.headers) === 'unavailable')
    return { state: 'error', reason: 'unavailable', evidence: `${url} answered ${response.status}` }
  if (response.status !== 200) return { state: 'fail', evidence: `${url} answered ${response.status}` }
  const type = response.headers.get('content-type') ?? ''
  // a soft 404: the site's HTML for an unknown path
  if (/html/.test(type) || /^\s*</.test(text)) return { state: 'fail', evidence: `${url} answers HTML (${type || 'untyped'}), not a security.txt` }

  const contact = fields(text, 'contact')
  const expires = fields(text, 'expires')
  const canonical = fields(text, 'canonical')
  const problems: string[] = []
  if (contact.length === 0) problems.push('no Contact: field')
  const unreachable = contact.filter(value => !reachable(value))
  if (unreachable.length) problems.push(`Contact ${unreachable.map(value => `"${value}"`).join(', ')} is not a mailto: address, a tel: number or an https: URL`)
  if (expires.length === 0) problems.push('no Expires: field')
  else {
    const date = new Date(expires[0] as string)
    if (Number.isNaN(date.getTime())) problems.push(`Expires: "${expires[0]}" is not a date`)
    else if (date <= now) problems.push(`it expired on ${expires[0]}`)
    else if (date.getTime() - now.getTime() > MAX_DAYS * DAY) problems.push(`Expires ${expires[0]} is more than a year ahead`)
  }
  if (canonical.length > 0 && !canonical.some(value => URL.canParse(value) && sameUrl(value, url)))
    problems.push(`Canonical ${canonical.join(', ')} is not ${url}, so the file was copied from elsewhere`)
  if (problems.length > 0) return { state: 'fail', evidence: `${url}: ${problems.join('; ')}` }
  return { state: 'pass', evidence: `${url}: Contact ${contact[0]}, Expires ${expires[0]}` }
}
