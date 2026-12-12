// DNS over HTTPS for the items that read the domain's records (email-auth, mta-sts, caa, and reach.ts). The engine's `dns` kind has
// the same lookup but the SDK doesn't export it yet: once it does (`lookup` in just-standards/sdk), this file goes.
import { env } from 'just-standards/sdk'

const TYPES = { A: 1, AAAA: 28, TXT: 16, MX: 15, CAA: 257 } as const

/**
 * The values of `name`'s records of `type`, over DNS-over-HTTPS (STANDARDS_DOH_URL): a TXT record's quoted parts
 * joined, an MX as `10 mx.acme.test.`, a CAA as `0 issue "letsencrypt.org"`. Throws when the resolver can't answer.
 */
export async function records(name: string, type: keyof typeof TYPES): Promise<string[]> {
  const url = `${env().STANDARDS_DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`
  const response = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const answer = (await response.json()) as { Status?: number; Answer?: { type: number; data: string }[] }
  // 0 is an answer, 3 (NXDOMAIN) is "no such name": both mean "these records", possibly none; anything else is a failure
  if (answer.Status !== undefined && answer.Status !== 0 && answer.Status !== 3) throw new Error(`${name} ${type}: DNS status ${answer.Status}`)
  const values = (answer.Answer ?? []).filter(record => record.type === TYPES[type]).map(record => record.data)
  return type === 'TXT' ? values.map(value => value.replace(/"\s*"/g, '').replace(/^"|"$/g, '')) : values
}

/** The TXT records of `name`. */
export const txt = (name: string) => records(name, 'TXT')
