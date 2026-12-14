import { assertValue } from '../expect.ts'
import type { Check, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { env } from '../../env/index.ts'

type DnsCheck = Extract<Check, { kind: 'dns' }>

const TYPES = { A: 1, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, CAA: 257 } as const
/** The record types `lookup` reads. */
export type DnsType = keyof typeof TYPES
const dohUrl = () => env().STANDARDS_DOH_URL

/** The asset's domain: its URL's host without `www.`. */
export const domainOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

/**
 * The record values of one name and type, over DNS-over-HTTPS (STANDARDS_DOH_URL): a TXT record's quoted parts joined
 * into one string, an MX as `10 mx.acme.test.`, a CAA as `0 issue "letsencrypt.org"`. None when the name has no such
 * record or doesn't exist (NXDOMAIN). Throws when the resolver can't answer (SERVFAIL, REFUSED, an HTTP error): a
 * failed lookup is not "no record".
 */
export async function lookup(name: string, type: DnsType): Promise<string[]> {
  const url = `${dohUrl()}?name=${encodeURIComponent(name)}&type=${type}`
  const response = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const answer = (await response.json()) as { Status?: number; Answer?: { type: number; data: string }[] }
  // 0: an answer; 3 (NXDOMAIN): no such name, so no records; anything else: the resolver couldn't say
  if (answer.Status !== undefined && answer.Status !== 0 && answer.Status !== 3)
    throw new Error(`the resolver answered DNS status ${answer.Status} for ${type} ${name}`)
  const values = (answer.Answer ?? []).filter(record => record.type === TYPES[type]).map(record => record.data)
  return type === 'TXT' ? values.map(value => value.replace(/"\s*"/g, '').replace(/^"|"$/g, '')) : values
}

export async function dns(check: DnsCheck, { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const domain = domainOf(asset.url)
  const failures: string[] = []
  const seen: string[] = []
  for (const record of check.records) {
    const name = record.name === '@' ? domain : `${record.name}.${domain}`
    let values: string[]
    try {
      values = await lookup(name, record.type)
    } catch (error) {
      return { state: 'error', reason: 'error', evidence: `DNS lookup of ${record.type} ${name} failed: ${(error as Error).message}` }
    }
    const label = `${record.type} ${name}`
    if (values.length === 0) {
      failures.push(`no ${label} record`)
      continue
    }
    // One record that holds is enough: a domain has several TXT records, and only one is SPF.
    const misses = await Promise.all(values.map(value => assertValue(label, value, record.expect)))
    if (misses.includes(undefined)) seen.push(label)
    else failures.push(`${misses[0]} (${values.map(v => `"${v.slice(0, 80)}"`).join(', ')})`)
  }
  if (failures.length > 0) return { state: 'fail', evidence: failures.join('; ') }
  return { state: 'pass', evidence: seen.join(', ') }
}
