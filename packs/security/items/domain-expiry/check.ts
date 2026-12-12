import { connect } from 'node:net'
import { type Context, get, type Outcome } from 'just-standards/sdk'

const MIN_DAYS = 60
const MAX_DAYS = 3654
const DAY = 86_400_000
const BOOTSTRAP = 'https://data.iana.org/rdap/dns.json'
const IANA_WHOIS = 'whois.iana.org'
const TIMEOUT = 10_000

// Second-level labels under which a registrable domain has three labels: example.co.uk, example.com.au.
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'])
// Hosts whose subdomains belong to the platform: its owner renews the domain, not the site's.
const HOSTED = [
  'github.io',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'azurewebsites.net',
]

/** The domain a registrar renews for a host: `avis.sk` for `www.avis.sk`, `acme.co.uk` for `shop.acme.co.uk`; or the platform it is hosted under. */
export function registrable(host: string): { domain: string } | { platform: string } {
  const name = host.toLowerCase().replace(/\.$/, '')
  const platform = HOSTED.find(suffix => name === suffix || name.endsWith(`.${suffix}`))
  if (platform) return { platform }
  const labels = name.split('.')
  const three = labels.length >= 3 && SECOND_LEVEL.has(labels.at(-2) as string) && (labels.at(-1) as string).length === 2
  return { domain: labels.slice(three ? -3 : -2).join('.') }
}

interface Rdap {
  events?: { eventAction?: string; eventDate?: string }[]
}

/** The expiry an RDAP domain answer states, if any. */
export function rdapExpiry(answer: Rdap) {
  const date = answer.events?.find(event => event.eventAction === 'expiration')?.eventDate
  return date && !Number.isNaN(Date.parse(date)) ? new Date(date) : undefined
}

let bootstrap: Promise<[string[], string[]][]> | undefined

/** The registry's RDAP base URL for a TLD, from IANA's bootstrap file; undefined when the registry runs none. */
export async function rdapBase(tld: string) {
  bootstrap ??= get(BOOTSTRAP)
    .then(response => response.json() as Promise<{ services: [string[], string[]][] }>)
    .then(file => file.services)
    .catch(error => {
      bootstrap = undefined
      throw error
    })
  const service = (await bootstrap).find(([tlds]) => tlds.includes(tld))
  return service?.[1].find(url => url.startsWith('https://')) ?? service?.[1][0]
}

/** One WHOIS query (RFC 3912): the query and CRLF to port 43, the answer until the server closes. */
export function whois(server: string, query: string, port = 43): Promise<string> {
  return new Promise((done, fail) => {
    let text = ''
    const socket = connect({ host: server, port, timeout: TIMEOUT }, () => socket.write(`${query}\r\n`))
    socket.setEncoding('utf8')
    socket.on('data', chunk => (text += chunk))
    socket.on('end', () => done(text))
    socket.on('error', fail)
    socket.on('timeout', () => {
      socket.destroy()
      fail(new Error(`no answer from ${server} within ${TIMEOUT / 1000} s`))
    })
  })
}

/**
 * The fields a WHOIS answer states the expiry in, the registry's own first: a registrar's date (or a reseller's, further
 * down) can differ from the registry's, and only the registry's decides when the domain lapses.
 */
const EXPIRY_FIELDS = [
  'registry expiry date',
  'valid until',
  'expiration date',
  'expiry date',
  'paid-till',
  'expires on',
  'expires',
  'expire',
  'expiration time',
  'renewal date',
  'registrar registration expiration date',
]

/** The expiry a WHOIS answer states: `Valid Until: 2027-06-15` (SK-NIC), `Registry Expiry Date: 2027-06-12T22:03:49Z`, `15.06.2027`. */
export function whoisExpiry(text: string) {
  // a field at the start of a line: remarks and disclaimers (`% …`, `# …`, `>>> …`) don't count
  const value = EXPIRY_FIELDS.map(field => text.match(new RegExp(`^[ \\t]*${field}[ \\t]*:[ \\t]*(.+?)[ \\t]*$`, 'im'))?.[1]).find(Boolean)
  if (!value) return undefined
  const dotted = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/)
  const date = dotted
    ? new Date(Date.UTC(Number(dotted[3]), Number(dotted[2]) - 1, Number(dotted[1])))
    : new Date(value.replace(/^(\d{4})\.(\d\d)\.(\d\d)/, '$1-$2-$3'))
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** Registries without RDAP whose WHOIS server is known here, for when IANA's WHOIS doesn't answer. */
export const WHOIS_SERVERS: Record<string, string> = { eu: 'whois.eu' }

/** The registry's WHOIS server for a TLD, as IANA names it, else as WHOIS_SERVERS knows it. */
export async function whoisServer(tld: string, ask = whois) {
  try {
    const named = (await ask(IANA_WHOIS, tld)).match(/^whois:\s*(\S+)/im)?.[1]
    if (named) return named
  } catch (error) {
    if (!WHOIS_SERVERS[tld]) throw error
  }
  return WHOIS_SERVERS[tld]
}

/**
 * Whether a WHOIS answer holds the domain's record (`Domain: infinityforwarding.eu`, `Domain Name: EXAMPLE.COM`): a
 * registry that answers with the record but no expiry field doesn't publish one (EURid for .eu).
 */
export function hasRecord(text: string, domain: string) {
  return new RegExp(`^[ \\t]*domain(?: name)?[ \\t]*:[ \\t]*${domain.replace(/\./g, '\\.')}[ \\t]*$`, 'im').test(text)
}

/** The registrar a WHOIS answer names: `Registrar: X`, or EURid's block (`Registrar:` then `Name: X`). */
export function registrarOf(text: string) {
  const name =
    text.match(/^[ \t]*registrar[ \t]*:[ \t]*(\S.*?)[ \t]*$/im)?.[1] ??
    text.match(/^[ \t]*registrar[ \t]*:[ \t]*\r?\n[ \t]*name[ \t]*:[ \t]*(\S.*?)[ \t]*$/im)?.[1]
  return name
}

export interface Found {
  expires: Date
  source: string
}

/** A registry that publishes no expiry date: the domain exists, and only its registrar knows when it lapses. */
export interface Withheld {
  withheld: string
}

/**
 * The domain's expiry: from the registry's RDAP, else its WHOIS (SK-NIC, EURid and others run no RDAP). Withheld when the
 * registry answers with the domain's record but publishes no expiry; a string says why there is none.
 */
export async function expiryOf(domain: string, ask = whois, rdap = rdapBase): Promise<Found | Withheld | string> {
  const tld = domain.split('.').at(-1) as string
  const notes: string[] = []
  try {
    const base = await rdap(tld)
    if (base) {
      const url = `${base.replace(/\/?$/, '/')}domain/${domain}`
      const response = await get(url, { headers: { accept: 'application/rdap+json' } })
      if (response.ok) {
        const expires = rdapExpiry((await response.json()) as Rdap)
        if (expires) return { expires, source: `RDAP ${new URL(url).host}` }
        notes.push(`RDAP ${new URL(url).host} states no expiration`)
      } else {
        await response.body?.cancel()
        notes.push(`RDAP ${new URL(url).host} answered ${response.status}`)
      }
    } else notes.push(`.${tld} has no RDAP service in IANA's bootstrap`)
  } catch (error) {
    notes.push(`RDAP failed (${(error as Error).message})`)
  }
  try {
    const server = await whoisServer(tld, ask)
    if (!server) return `${notes.join('; ')}; IANA names no WHOIS server for .${tld}`
    const answer = await ask(server, domain)
    const expires = whoisExpiry(answer)
    if (expires) return { expires, source: `WHOIS ${server}` }
    if (hasRecord(answer, domain)) {
      const registrar = registrarOf(answer)
      return {
        withheld: `the .${tld} registry publishes no expiry date: WHOIS ${server} lists ${domain} without one, and .${tld} has no RDAP. ${registrar ? `Its registrar, ${registrar}, knows when it lapses` : 'Its registrar knows when it lapses'}: keep auto-renewal on there`,
      }
    }
    notes.push(`WHOIS ${server} states no expiry for ${domain}`)
  } catch (error) {
    notes.push(`WHOIS failed (${(error as Error).message})`)
  }
  return notes.join('; ')
}

export function judge(domain: string, { expires, source }: Found, now = new Date()): Outcome {
  const days = Math.floor((expires.getTime() - now.getTime()) / DAY)
  const date = expires.toISOString().slice(0, 10)
  // registries register for ten years at most (ICANN's limit, and ccTLDs keep to it): a later date is not a registry's
  if (days > MAX_DAYS) return { state: 'error', evidence: `${domain}: ${source} states an expiry of ${date}, more than ten years out, which no registry gives` }
  if (days < MIN_DAYS) {
    const when = days < 0 ? `expired ${-days} days ago` : `expires in ${days} days`
    return { state: 'fail', evidence: `${domain} ${when} (${date}, ${source}), under ${MIN_DAYS}: renew it or turn on auto-renewal` }
  }
  return { state: 'pass', evidence: `${domain} is registered until ${date}, ${days} days from now (${source})` }
}

/** The site's domain is registered for 60 more days or longer. */
export default async function domainExpiry({ asset }: Context, now = new Date(), ask = whois, rdap = rdapBase): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const host = new URL(asset.url).hostname
  if (host === 'localhost' || /^[\d.]+$|:/.test(host)) return { state: 'error', evidence: `${host} is not a registered domain` }
  const name = registrable(host)
  if ('platform' in name)
    return {
      state: 'na',
      evidence: `${host} is a subdomain of ${name.platform}: the platform's domain, not one the business registers; give the site its own domain to have it checked`,
    }
  const found = await expiryOf(name.domain, ask, rdap)
  if (typeof found === 'string') return { state: 'error', evidence: `the expiry of ${name.domain} could not be read: ${found}` }
  if ('withheld' in found) return { state: 'na', evidence: found.withheld }
  return judge(name.domain, found, now)
}
