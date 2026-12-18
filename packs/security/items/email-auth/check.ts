import { type Context, lookup, type Outcome, siteOf } from 'just-standards/sdk'

/** RFC 7208 §4.6.4: an SPF evaluation may cause at most 10 DNS lookups, or receivers fail it (permerror). */
export const MAX_LOOKUPS = 10
/** Terms that cost a DNS lookup. */
const LOOKUP = /^[+~?-]?(include|a|mx|ptr|exists)(:|\/|$)|^redirect=/i

const spfOf = async (domain: string) => (await lookup(domain, 'TXT')).filter(record => /^v=spf1(\s|$)/i.test(record.trim()))

export interface Spf {
  record: string
  /** DNS lookups the whole evaluation costs, includes and redirects followed */
  lookups: number
  /** the `all` qualifier in force: from the record, or from the record a redirect names */
  all?: '+' | '-' | '~' | '?'
  problems: string[]
}

/**
 * Counts the lookups of `domain`'s SPF, following include: and redirect=, and finds the `all` in force. A loop is a
 * domain that includes one of its own ancestors (`path`): two includes sharing a third are no loop, and that third's
 * lookups count twice, as receivers count them.
 */
export async function walkSpf(domain: string, depth = 0, path: readonly string[] = []): Promise<Omit<Spf, 'record'>> {
  const problems: string[] = []
  if (path.includes(domain) || depth > MAX_LOOKUPS) return { lookups: 0, problems: [`SPF of ${domain} loops`] }
  const inside = [...path, domain]
  const records = await spfOf(domain)
  if (records.length === 0) return { lookups: 0, problems: [`${domain} has no SPF record`] }
  if (records.length > 1) problems.push(`${domain} has ${records.length} SPF records, so receivers fail it (permerror)`)
  const terms = (records[0] as string).trim().split(/\s+/).slice(1)
  let lookups = 0
  let all: Spf['all']
  let redirect: string | undefined
  for (const term of terms) {
    if (LOOKUP.test(term)) lookups++
    const include = term.match(/^[+~?-]?include:(.+)$/i)?.[1]
    if (include) {
      const inner = await walkSpf(include, depth + 1, inside)
      lookups += inner.lookups
      problems.push(...inner.problems)
    }
    const qualifier = term.match(/^([+~?-]?)all$/i)
    if (qualifier) all = (qualifier[1] || '+') as Spf['all']
    redirect ??= term.match(/^redirect=(.+)$/i)?.[1]
  }
  // redirect= applies only when there is no `all`
  if (redirect && !all) {
    const target = await walkSpf(redirect, depth + 1, inside)
    lookups += target.lookups
    problems.push(...target.problems)
    all = target.all
  }
  return { lookups, all, problems }
}

export interface Dmarc {
  name: string
  record?: string
  problems: string[]
  /** what would help but isn't missing protection: aggregate reports */
  notes: string[]
  enforcing: boolean
}

const tagsOf = (record: string) =>
  new Map(
    record
      .split(';')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const at = part.indexOf('=')
        return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()] as const
      }),
  )

/** The DMARC record for `domain`, at `_dmarc.<domain>`, else at its organizational domain (where `sp` applies). */
export async function dmarc(domain: string): Promise<Dmarc> {
  const labels = domain.split('.')
  for (let at = 0; at <= labels.length - 2; at++) {
    const org = labels.slice(at).join('.')
    const name = `_dmarc.${org}`
    const records = (await lookup(name, 'TXT')).filter(record => /^v=DMARC1\s*(;|$)/i.test(record.trim()))
    if (records.length === 0) continue
    const problems: string[] = []
    if (records.length > 1) problems.push(`${name} has ${records.length} DMARC records, so receivers ignore them`)
    const record = records[0] as string
    const tags = tagsOf(record)
    // on a subdomain the organizational record's sp (else p) applies
    const policy = (at > 0 ? (tags.get('sp') ?? tags.get('p')) : tags.get('p'))?.toLowerCase()
    const enforcing = policy === 'quarantine' || policy === 'reject'
    const tag = at > 0 && tags.has('sp') ? 'sp' : 'p'
    if (!enforcing)
      problems.push(`${name} ${tag}=${policy ?? '(none)'}${at > 0 ? ' (for this subdomain)' : ''}, so mail failing SPF and DKIM is still delivered`)
    const rua = tags.get('rua')
    // reports don't protect anything (RFC 7489 §6.3: rua is optional), but without them nobody sees who sends as the domain
    const notes = !rua || !/(^|,)\s*mailto:[^,@\s]+@[^,\s]+/i.test(rua) ? [`${name} has no rua=mailto:, so nobody sees who sends as the domain`] : []
    // sp is optional (RFC 7489 §6.3) and judged where it applies, on a subdomain asset (above); on the domain itself a
    // sp=none protects the domain's own mail, so it is named, not failed
    // pct is optional too (RFC 7489 §6.3, default 100) and below 100 is a rollout step, not a fault: named, not failed
    const pct = tags.get('pct')
    if (pct !== undefined && pct !== '100') notes.push(`${name} pct=${pct}, so the policy applies to only part of the mail failing DMARC`)
    const sp = tags.get('sp')?.toLowerCase()
    if (at === 0 && sp && !['quarantine', 'reject'].includes(sp))
      notes.push(`${name} sp=${sp} asks receivers to deliver mail failing DMARC from subdomains that publish no DMARC record of their own`)
    return { name, record, problems, notes, enforcing: enforcing && problems.length === 0 }
  }
  return { name: `_dmarc.${domain}`, problems: [`no DMARC record at _dmarc.${domain}`], notes: [], enforcing: false }
}

/**
 * One SPF record that ends in -all, or ~all under an enforcing DMARC, in at most 10 DNS lookups (includes and redirects
 * followed); and a DMARC record with p=quarantine or reject. A pct under 100, an sp=none on the domain and a missing rua are
 * note under "to improve", not a finding: the policy protects without it.
 * A subdomain without an SPF of its own (app.acme.com, which sends no mail) is judged by its organizational domain's
 * SPF when the DMARC it inherits enforces (sp, else p): mail claiming the subdomain then fails DMARC and is rejected.
 * A `newsletter` asset's host is the domain its mail is sent from, so it needs an SPF of its own, subdomain or not.
 */
export default async function emailAuth({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const host = new URL(asset.url).hostname.replace(/^www\./, '')
  let domain = host
  let spf: Omit<Spf, 'record'>
  let policy: Dmarc
  let record: string | undefined
  try {
    policy = await dmarc(host)
    record = (await spfOf(host))[0]
    if (!record && policy.enforcing && asset.kind !== 'newsletter' && siteOf(host) !== host) {
      domain = siteOf(host)
      record = (await spfOf(domain))[0]
    }
    spf = await walkSpf(domain)
  } catch (error) {
    return { state: 'error', evidence: `DNS lookup for ${host} failed: ${(error as Error).message}` }
  }
  const problems = [...spf.problems]
  if (record) {
    if (spf.lookups > MAX_LOOKUPS) problems.push(`SPF of ${domain} costs ${spf.lookups} DNS lookups, over ${MAX_LOOKUPS}, so receivers fail it (permerror)`)
    if (!spf.all) problems.push(`SPF of ${domain} ends in no all, so anyone else is neutral`)
    else if (spf.all === '+' || spf.all === '?') problems.push(`SPF of ${domain} ends in ${spf.all}all, so anyone may send as the domain`)
    else if (spf.all === '~' && !policy.enforcing) problems.push(`SPF of ${domain} ends in ~all, which only an enforcing DMARC makes hold`)
  }
  problems.push(...policy.problems)
  if (problems.length > 0) return { state: 'fail', evidence: problems.join('; ') }
  return {
    state: 'pass',
    evidence: `SPF${domain === host ? '' : ` of ${domain} (${host} has none and sends no mail)`} "${record}" (${spf.lookups} lookups, ${spf.all}all); ${policy.name} "${policy.record}"${policy.notes.length ? `. To improve: ${policy.notes.join('; ')}` : ''}`,
  }
}
