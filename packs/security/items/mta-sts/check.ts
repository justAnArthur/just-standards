import { type Context, get, lookup, type Outcome } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { notServed } from '../../reach.ts'

/** RFC 8461 §3.2: max_age is at most 31557600 seconds (about a year). */
export const MAX_AGE = 31_557_600

export interface Policy {
  version?: string
  mode?: string
  mx: string[]
  maxAge?: string
}

/** The policy file's fields; only the first of each counts, except `mx`, which may repeat (§3.2). */
export function parsePolicy(text: string): Policy {
  const policy: Policy = { mx: [] }
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(':')
    if (at < 0) continue
    const key = line.slice(0, at).trim().toLowerCase()
    const value = line.slice(at + 1).trim()
    if (key === 'mx') policy.mx.push(value.toLowerCase())
    else if (key === 'version') policy.version ??= value
    else if (key === 'mode') policy.mode ??= value
    else if (key === 'max_age') policy.maxAge ??= value
  }
  return policy
}

/** §4.1: an mx pattern matches the host itself, or `*.` matches exactly one leftmost label. */
export function matches(pattern: string, host: string) {
  const name = host.toLowerCase().replace(/\.$/, '')
  if (pattern.startsWith('*.')) {
    const rest = pattern.slice(2)
    return name.endsWith(`.${rest}`) && !name.slice(0, -rest.length - 1).includes('.')
  }
  return name === pattern.replace(/\.$/, '')
}

/** Where a domain's policy is served: `https://mta-sts.<domain>/.well-known/mta-sts.txt` (§3.2). */
export const policyUrl = (domain: string) => `https://mta-sts.${domain}/.well-known/mta-sts.txt`

/**
 * A domain that receives mail publishes an MTA-STS policy in enforce mode: one `_mta-sts` TXT record (v=STSv1 with an
 * id), and the policy file at https://mta-sts.<domain>/ answering 200 as text/plain without a redirect, with
 * version STSv1, mode enforce, an mx pattern for every MX host and a valid max_age. A domain without MX is n/a.
 * TLS reporting (`_smtp._tls`, RFC 8460) is named under "to improve" when missing. `urlOf` is for tests.
 */
export default async function mtaSts({ asset }: Context, urlOf = policyUrl): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const domain = new URL(asset.url).hostname.replace(/^www\./, '')
  let mx: string[]
  let sts: string[]
  let tlsrpt: string[]
  try {
    mx = (await lookup(domain, 'MX')).map(value => (value.trim().split(/\s+/)[1] ?? '').replace(/\.$/, '').toLowerCase()).filter(Boolean)
    // a null MX (`0 .`, RFC 7505) says the domain takes no mail
    if (mx.length === 0) return { state: 'na', evidence: `${domain} has no MX record, so it receives no mail` }
    sts = (await lookup(`_mta-sts.${domain}`, 'TXT')).filter(record => /^v=STSv1\s*;/i.test(record.trim()))
    tlsrpt = (await lookup(`_smtp._tls.${domain}`, 'TXT')).filter(record => /^v=TLSRPTv1\s*;/i.test(record.trim()))
  } catch (error) {
    return { state: 'error', evidence: `DNS lookup for ${domain} failed: ${(error as Error).message}` }
  }
  if (sts.length === 0) return { state: 'fail', evidence: `no _mta-sts.${domain} TXT record (v=STSv1), so senders may deliver to ${domain} without TLS` }
  if (sts.length > 1) return { state: 'fail', evidence: `_mta-sts.${domain} has ${sts.length} v=STSv1 records, so senders ignore them (RFC 8461 §3.1)` }
  if (!/(^|;)\s*id=[A-Za-z0-9]{1,32}\s*(;|$)/.test(sts[0] as string))
    return { state: 'fail', evidence: `_mta-sts.${domain} "${sts[0]}" has no id of 1 to 32 letters and digits` }

  const url = urlOf(domain)
  let response: Response
  try {
    response = await get(url, { redirect: 'manual' })
  } catch (error) {
    const message = (error as Error).message
    // the policy host's own faults: a certificate senders won't trust, no listener, no address; anything else may be the checker's
    if (/CERT|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test((error as { code?: string }).code ?? ''))
      return { state: 'fail', evidence: `${url} has no certificate senders trust (${message}), so they find no policy` }
    let gone: string | undefined
    try {
      gone = await notServed(url, error)
    } catch (lookup) {
      return { state: 'error', evidence: `${url} couldn't be fetched (${message}) and DNS couldn't say why (${(lookup as Error).message})` }
    }
    if (gone) return { state: 'fail', evidence: `${url} is not served (${gone}), so senders find no policy` }
    return { state: 'error', evidence: `${url} couldn't be fetched (${message}), so whether ${domain} publishes a policy is unknown` }
  }
  const turnedAway = refusal(response)
  if (turnedAway) {
    await response.body?.cancel()
    return { state: 'error', reason: 'refused', evidence: `${url}: ${turnedAway}` }
  }
  const text = await response.text()
  if (response.status !== 200)
    return {
      state: 'fail',
      evidence: `${url} answered ${response.status}${response.status >= 300 && response.status < 400 ? ' (senders follow no redirect)' : ''}`,
    }
  const type = response.headers.get('content-type') ?? ''
  if (!/^text\/plain\b/i.test(type)) return { state: 'fail', evidence: `${url} is served as ${type || 'untyped'}, not text/plain` }

  const policy = parsePolicy(text)
  const problems: string[] = []
  if (policy.version !== 'STSv1') problems.push(`version is ${policy.version ?? 'missing'}, not STSv1`)
  if (policy.mode !== 'enforce')
    problems.push(policy.mode === 'testing' ? 'mode is testing, so senders still deliver when TLS fails' : `mode is ${policy.mode ?? 'missing'}, not enforce`)
  const maxAge = Number(policy.maxAge)
  if (!policy.maxAge || !/^\d+$/.test(policy.maxAge) || maxAge > MAX_AGE) problems.push(`max_age ${policy.maxAge ?? 'missing'} is not 0 to ${MAX_AGE} seconds`)
  const uncovered = mx.filter(host => !policy.mx.some(pattern => matches(pattern, host)))
  if (uncovered.length > 0) problems.push(`no mx line matches ${uncovered.join(', ')}, so mail to it would be refused`)
  if (problems.length > 0) return { state: 'fail', evidence: `${url}: ${problems.join('; ')}` }
  const note = tlsrpt.length === 0 ? `. To improve: no _smtp._tls.${domain} TLS-RPT record, so nobody hears when a sender's TLS fails` : ''
  return { state: 'pass', evidence: `${url}: mode enforce, mx ${policy.mx.join(', ')} covering ${mx.join(', ')}, max_age ${policy.maxAge}${note}` }
}
