// Telling a blank to fill from a secret, for checks that read config and example files: a value by its whole shape,
// and a URL's password by the hosts it is written with.

/** Words that say a value is a blank to fill, read only as a whole word of it (`your-key`, `ChangeMe`), never inside one. */
const MARKERS = new Set([
  'your',
  'yours',
  'changeme',
  'change',
  'replaceme',
  'replace',
  'placeholder',
  'dummy',
  'sample',
  'example',
  'todo',
  'fixme',
  'redacted',
  'fake',
  'insert',
  'enter',
  'here',
  'tbd',
])
/** A shell variable with a default (`${VAR:-x}`, `${VAR-x}`, `${VAR:=x}`, `${VAR=x}`): the default is the value written. */
const DEFAULTED = /\$\{\w+:?[-=]([^{}]*)\}/g
/** A reference to a value kept elsewhere: `${VAR}`, `{{ var }}`, `$(cmd)`, `$VAR`, `%VAR%`, `process.env.VAR`, `{env:VAR}`, `<from the dashboard>`. */
const REFERENCE = /\$\{\w*\}|\{\{[^{}]*\}\}|\$\([^()]*\)|^\$[A-Za-z_]\w*$|^%[A-Za-z_]\w*%$|\bprocess\.env\.\w+|\{env:[^{}]*\}|<[^<>]*>/g
/** Runs of punctuation that fill a blank: `****`, `...`, `…`, `##`. */
const FILL_RUN = /\*+|\.{3,}|…+|#{2,}/g
/** A word of a placeholder: lower or upper case letters, or Title-case words run together (`LocalDevelopmentSecretKey`), each of 1 to 15 letters, with up to 3 digits after. */
const WORD = /^([a-z]{1,15}|[A-Z]{1,15}|[A-Z]?[a-z]{1,15}([A-Z][a-z]{1,15})*)\d{0,3}$/
/** A short number in a placeholder's words (`32-characters`, `production-1`): a word, never a blank on its own. */
const NUMBER = /^\d{1,5}$/

/**
 * Characters that fill a blank: `xxxx`, a run of one digit (`0000`), digits counted out (`123456`, `0123456789`). A short
 * number (`123`) is not one: `Secret-123` is a chosen password.
 */
function fill(token: string) {
  if (/^x+$/i.test(token)) return true
  if (/^(\d)\1{3,}$/.test(token)) return true
  return token.length >= 6 && ('01234567890'.includes(token) || '9876543210'.includes(token))
}

/** The words of a token, its Title-case parts apart: `LocalSecret` is `local` and `secret`. */
const partsOf = (token: string) =>
  token
    .replace(/\d+$/, '')
    .split(/(?=[A-Z][a-z])/)
    .map(part => part.toLowerCase())

/**
 * The value a config gives when its variables are unset: a shell default (`${STRIPE_KEY:-sk_live_…}`) is its default,
 * read as the value it is. Quotes around the whole value are dropped.
 */
export function literal(value: string) {
  return value
    .trim()
    .replace(/^(["'`])(.*)\1$/, '$2')
    .replace(DEFAULTED, (_, fallback: string) => fallback || '${}')
}

/**
 * Whether a value is a placeholder by its whole shape: empty; a reference to a value kept elsewhere (`${VAR}`,
 * `<your key>`; a shell default is read as its default); or made only of words, short numbers, fill characters
 * (`xxxx`, `***`, `0000`) and punctuation, with at least one whole word or fill that says it is a blank
 * (`your_api_key_here`, `change-this-secret-in-production`, `sk_test_xxxxxxxx`, `[YOUR-TOKEN]`). A random run is one
 * token that is no word, so a key that spells `your` inside it is a secret; and a value in a password policy's shape
 * (capitals, small letters and digits: `Example_Real_Pass_99`) is a chosen one. `markers` adds words that say a value is a
 * blank in the caller's setting (`local` in an example file).
 */
export function placeholder(value: string, markers: readonly string[] = []): boolean {
  const text = literal(value).replace(REFERENCE, ' xxx ').replace(FILL_RUN, ' xxx ')
  const tokens = text.split(/[^A-Za-z0-9]+/).filter(Boolean)
  // empty, or punctuation only (`-`, `.`): nothing chosen
  if (tokens.length === 0) return true
  if (!tokens.every(token => fill(token) || NUMBER.test(token) || WORD.test(token))) return false
  const chosen = tokens.filter(token => !fill(token))
  if (/[A-Z]/.test(chosen.join('')) && /[a-z]/.test(chosen.join('')) && /\d/.test(chosen.join(''))) return false
  const marks = new Set([...MARKERS, ...markers.map(marker => marker.toLowerCase())])
  return tokens.some(token => fill(token) || (!NUMBER.test(token) && partsOf(token).some(part => marks.has(part))))
}

/** A password in a URL, with the hosts it is written with (without ports). */
export type UrlPassword = { password: string; hosts: string[] }

const DATABASE_SCHEME = /\b(?:postgres(?:ql)?(?:\+\w+)?|mysql(?:\+\w+)?|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\//
const ANY_SCHEME = /\b[a-z][\w+.-]*:\/\//
const CREDENTIALS = /[^:\s/'"@]*:([^@\s'"]+)@([^/\s'"?#]+)/
const urlPattern = (scheme: RegExp) => new RegExp(scheme.source + CREDENTIALS.source, 'g')
const DATABASE_URL = urlPattern(DATABASE_SCHEME)
const ANY_URL = urlPattern(ANY_SCHEME)

/**
 * The passwords written in URLs on a line (`postgres://app:…@db.acme.io:5432,db2.acme.io/app`): of databases and
 * queues by default, of any scheme with `any`.
 */
export function urlPasswords(line: string, any = false): UrlPassword[] {
  return [...line.matchAll(any ? ANY_URL : DATABASE_URL)].map(([, password = '', authority = '']) => ({
    password,
    hosts: authority.split(',').map(host => host.replace(/:\d*$/, '')),
  }))
}

/** The developer's own machine, a container's name for it, or a compose service (a name without a dot): no real database is reached there. */
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[A-Za-z][\w-]*)$/
/** Names reserved for examples and tests (RFC 2606, RFC 6761): no real database answers there. */
const RESERVED_HOST = /^([\w-]+\.)*(example\.(com|net|org)|example|test|invalid|localhost)$/i
/** Passwords that say they are made up. A human one (`Summer2024!`) is not, whatever host it is written with. */
const MADE_UP_PASSWORD = /^(p|pw|pwd|pass|passw(or)?d|secret|test|testing|user|u|x+|dev|local|fake|dummy|example)$/i

const localHost = (host: string) => LOCAL_HOST.test(host)
export const reservedHost = (host: string) => RESERVED_HOST.test(host)
export const madeUpPassword = (password: string) => MADE_UP_PASSWORD.test(password)
/**
 * A host written as a blank to fill: its first label in capitals (`HOST.neon.tech`), or a label with a fill or `your`
 * in it as a whole word (`ep-xxx-xxx-123456.us-east-2.aws.neon.tech`, `your-db.acme.io`).
 */
export const placeholderHost = (host: string) =>
  /^[\w.-]+$/.test(host) && (/^[A-Z][A-Z0-9_]*(\.|$)/.test(host) || host.split(/[.\-_]/).some(word => fill(word) || /^yours?$/i.test(word)))

/**
 * Whether a URL's password may be real: it isn't a placeholder (`your_password`, `${DB_PASSWORD}`), its hosts aren't
 * all local, and it isn't an obvious fake (`password`) on reserved or placeholder hosts only. A strong password on
 * `db.example.com` may be a real one copied there, so it counts.
 */
export function realPassword({ password, hosts }: UrlPassword) {
  if (placeholder(password) || hosts.every(localHost)) return false
  return !(madeUpPassword(password) && hosts.every(host => reservedHost(host) || placeholderHost(host)))
}
