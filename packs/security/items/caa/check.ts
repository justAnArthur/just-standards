import type { Context, Outcome } from 'just-standards/sdk'
import { records } from '../../dns.ts'

export interface Caa {
  /** where the relevant record set was found: the host or the nearest ancestor that has one */
  at: string
  tags: { tag: string; value: string }[]
}

/** `0 issue "letsencrypt.org"` → { tag: issue, value: letsencrypt.org }. */
export function parseCaa(data: string) {
  const match = data.match(/^\s*\d+\s+(\S+)\s+"?(.*?)"?\s*$/)
  return match ? { tag: (match[1] as string).toLowerCase(), value: match[2] as string } : undefined
}

/** RFC 8659 §3: the relevant record set is the host's, else its parent's, up the tree (the root excluded). */
export async function relevantCaa(host: string): Promise<Caa | undefined> {
  const labels = host.split('.')
  for (let at = 0; at < labels.length; at++) {
    const name = labels.slice(at).join('.')
    const tags = (await records(name, 'CAA')).flatMap(data => parseCaa(data) ?? [])
    if (tags.length > 0) return { at: name, tags }
  }
}

/** The CA domain an issue or issuewild value names (`letsencrypt.org; validationmethods=dns-01` → letsencrypt.org), or '' for `;`. */
const caOf = (value: string) => (value.split(';')[0] as string).trim()

/**
 * The host's relevant CAA record set names the CAs that may issue its certificates: at least one issue (or issuewild)
 * with a CA. A set of only iodef or unknown tags restricts nothing, and one where every issue is `;` forbids every CA,
 * so the next renewal fails.
 */
export default async function caa({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const host = new URL(asset.url).hostname
  let found: Caa | undefined
  try {
    found = await relevantCaa(host)
  } catch (error) {
    return { state: 'error', evidence: `DNS lookup of CAA for ${host} failed: ${(error as Error).message}` }
  }
  if (!found) return { state: 'fail', evidence: `no CAA record on ${host} or any parent, so any CA may issue a certificate for it` }
  const issuing = found.tags.filter(({ tag }) => tag === 'issue' || tag === 'issuewild')
  if (issuing.length === 0)
    return { state: 'fail', evidence: `CAA of ${found.at} has only ${[...new Set(found.tags.map(({ tag }) => tag))].join(', ')}, which restricts no CA` }
  const cas = [...new Set(issuing.map(({ value }) => caOf(value)).filter(Boolean))]
  if (!issuing.some(({ tag, value }) => tag === 'issue' && caOf(value)))
    return { state: 'fail', evidence: `CAA of ${found.at} lets no CA issue a certificate for ${host}, so the next renewal fails` }
  return { state: 'pass', evidence: `CAA of ${found.at}${found.at === host ? '' : ` (inherited by ${host})`} lets only ${cas.join(', ')} issue` }
}
