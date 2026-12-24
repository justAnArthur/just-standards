// Telling a blank to fill from a secret: a value by its whole shape, a URL's password by the hosts it is written with, a
// credential by its issuer's format. Checks that read config and example files use it, and the shortcut review before
// it posts.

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
/** Letters of a word: lower or upper case, or Title-case words run together (`LocalDevelopmentSecretKey`, `ThisIsATest`), each part of up to 15. */
// a Title-case part has 2 letters or more, or is `A` or `I`: random case-mixed letters (`kJhGf…`) are no words
const LETTERS = '[a-z]{1,15}|[A-Z]{1,15}|(?:[A-Z][a-z]{1,15}|[a-z]{2,15}|[AI])(?:[A-Z][a-z]{1,15}|[AI])*'
const WORD = new RegExp(`^(?:${LETTERS})$`)
/** Words with a number after (`ChangeMe123`, `Secret123`): a placeholder's word only when a part of it is a marker. */
const WORD_DIGITS = new RegExp(`^(?:${LETTERS})\\d{1,3}$`)
/** A count before a word (`32chars`). */
const COUNT_WORD = /^\d{1,3}[a-z]{1,15}$/
/** A short number among a placeholder's words (`32-characters`, `production-1`). */
const NUMBER = /^\d{1,5}$/
/** Characters that fill a blank: `xxxx`, `0000`. */
const FILL = /^(x+|0{3,})$/i
/**
 * Digits counted out (`123456`, `0123456789`): a word of a placeholder beside a marker (`your-key-123456`), never a
 * blank on its own: `123456` alone is a password.
 */
const counted = (token: string) => token.length >= 6 && ('01234567890'.includes(token) || '9876543210'.includes(token))

/** The words of a token, its Title-case parts apart: `LocalSecret` is `local` and `secret`, `ChangeMe123` is `change` and `me`. */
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
 * (`your_api_key_here`, `Your-32-Character-Secret-Here`, `sk_test_xxxxxxxx`, `[YOUR-TOKEN]`). A random run is one token
 * that is no word, so a key that spells `your` inside it is a secret. A word with a number after it is a chosen
 * password (`Pass99`, `Secret123`) unless a part of it is a marker (`ChangeMe123`, `YourStripeKeyHere123`), and
 * digits counted out (`123456`) are a blank only beside a marker. `markers` adds words that say a value is a blank in the
 * caller's setting (`local` in an example file).
 */
export function placeholder(value: string, markers: readonly string[] = []): boolean {
  const text = literal(value).replace(REFERENCE, ' xxx ').replace(FILL_RUN, ' xxx ')
  const tokens = text.split(/[^A-Za-z0-9]+/).filter(Boolean)
  // empty, or punctuation only (`-`, `.`): nothing chosen
  if (tokens.length === 0) return true
  const marks = new Set([...MARKERS, ...markers.map(marker => marker.toLowerCase())])
  const marked = (token: string) => (WORD.test(token) || WORD_DIGITS.test(token)) && partsOf(token).some(part => marks.has(part))
  const wordLike = (token: string) => FILL.test(token) || NUMBER.test(token) || counted(token) || WORD.test(token) || COUNT_WORD.test(token) || marked(token)
  return tokens.every(wordLike) && tokens.some(token => FILL.test(token) || marked(token))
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

/** The developer's own machine: any password there reaches nothing anyone else can. */
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|::1|0\.0\.0\.0|host\.docker\.internal)$/
/**
 * A name a database has on a private network (`db`, `postgres`, `supabase_db`, a compose or cluster service, any name
 * without a dot): a weak password is a local default there, a strong one may be production's (`pg-prod-01`, `redis-master`).
 */
const PRIVATE_NAME = /^[A-Za-z][\w-]*$/
/** Names reserved for examples and tests (RFC 2606, RFC 6761): no real database answers there. */
const RESERVED_HOST = /^([\w-]+\.)*(example\.(com|net|org)|example|test|invalid|localhost)$/i
/** Passwords that say they are made up. A human one (`Summer2024!`) is not, whatever host it is written with. */
const MADE_UP_PASSWORD = /^(p|pw|pwd|pass|passw(or)?d|secret|test|testing|user|u|x+|dev|local|fake|dummy|example)$/i
/** A password that is one short word, with up to 4 digits after (`postgres`, `root123`, `Postgres2024`): a local default, never a random one. */
const WEAK_PASSWORD = /^([a-z]{1,10}|[A-Z]{1,10}|[A-Z][a-z]{1,9})\d{0,4}$/

export const reservedHost = (host: string) => RESERVED_HOST.test(host)
export const madeUpPassword = (password: string) => MADE_UP_PASSWORD.test(password)
/**
 * A host written as a blank to fill: its first label in capitals (`HOST.neon.tech`), or a label with a fill or `your`
 * in it as a whole word (`ep-xxx-xxx-123456.us-east-2.aws.neon.tech`, `your-db.acme.io`).
 */
export const placeholderHost = (host: string) =>
  /^[\w.-]+$/.test(host) && (/^[A-Z][A-Z0-9_]*(\.|$)/.test(host) || host.split(/[.\-_]/).some(word => /^(x{3,}|0{3,}|yours?)$/i.test(word)))

/**
 * Whether a URL's password may be real. It isn't when it is a placeholder (`your_password`, `${DB_PASSWORD}`,
 * never one with a number in it), when every host is the developer's own machine (loopback), or when it is a placeholder
 * with a number (`ChangeMe123`), an obvious fake or one short word (`password`, `postgres123`) and every host is loopback, a private name (`db`, `supabase_db`), reserved
 * (`db.example.com`) or a blank (`HOST.neon.tech`). A strong password counts on every other host: on `db.example.com`
 * it may be a real one copied there, on `pg-prod-01` it may be production's.
 */
export function realPassword({ password, hosts }: UrlPassword) {
  if (hosts.every(host => LOOPBACK.test(host))) return false
  // a placeholder with a number in it (`ChangeMe123`, `Example_Real_Pass_99`) is in a chosen password's shape: excused
  // only where a weak one is
  const blank = placeholder(password)
  if (blank && !/\d/.test(password)) return false
  const weak = blank || madeUpPassword(password) || WEAK_PASSWORD.test(password)
  return !(weak && hosts.every(host => LOOPBACK.test(host) || PRIVATE_NAME.test(host) || reservedHost(host) || placeholderHost(host)))
}

/** Credentials by their issuer's format: a match is a secret wherever it is. */
const FORMATS: { id: string; pattern: RegExp }[] = [
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: 'stripe-live-key', pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/ },
  { id: 'slack-token', pattern: /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/ },
  { id: 'slack-webhook', pattern: /hooks\.slack\.com\/services\/T[0-9A-Z]+\/B[0-9A-Z]+\/[0-9A-Za-z]{20,}/ },
  { id: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'private-key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{32,}\b/ },
  { id: 'openai-key', pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}\b/ },
  { id: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: 'sendgrid-key', pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/ },
]

/** Names that hold a credential. */
const SECRET_NAME = /(secret|token|passw(or)?d|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key|client[_-]?secret|signing[_-]?key|webhook)/i
/**
 * A value that names a variable (`CROWDIN_PERSONAL_TOKEN`): upper-case words joined by `_`, no run of digits.
 * A base32 seed (`JBSWY3DP…`), an all-caps key or hyphenated words (a passphrase) are not names.
 */
const variableName = (value: string) => /^[A-Z]+(_[A-Z][A-Z0-9]*)+$/.test(value) && !/\d{2}/.test(value)
/** Names of settings that hold where something is, not a credential: `TOKEN_URL`, `SECRET_NAME`, `API_KEY_PATH`. */
const LOCATION_NAME = /(name|url|uri|path|endpoint|file|dir)$/i
/** Values that are a URL or a file path (`https://…`, `./keys/dev.pem`, `/run/secrets/token`), not a credential. */
const LOCATION_VALUE = /^([a-z][\w+.-]*:\/\/|\.{0,2}\/|~\/)|^[\w.-]+(\/[\w.-]+)+\.\w{1,5}$/i
/** Shannon entropy in bits per character. */
export function entropy(value: string) {
  const counts = new Map<string, number>()
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1)
  return [...counts.values()].reduce((sum, n) => sum - (n / value.length) * Math.log2(n / value.length), 0)
}

/** The database URLs on a line whose password may be real: not a placeholder, not local, not an obvious fake on reserved hosts. */
export const passwordUrls = (line: string) => urlPasswords(line).filter(realPassword)

/**
 * What on one line looks like a secret, by rule id; never the value. `config` also reads the line as a setting
 * (`NAME=value`), for a high-entropy value under a credential's name.
 */
export function credentialsIn(line: string, config: boolean): string[] {
  const found = FORMATS.filter(rule => rule.pattern.test(line)).map(rule => rule.id)
  if (passwordUrls(line).length) found.push('database-url-password')
  if (config && found.length === 0) {
    // NAME=value, NAME: value, "name": "value"; commented out too: a value in the repo is published either way
    const pair = line.match(/^\s*(?:#\s*)?(?:export\s+)?["']?([\w.-]+)["']?\s*[:=]\s*["']?([^"'\s,#]+)["']?\s*,?\s*(?:#.*)?$/)
    const [, name = '', written = ''] = pair ?? []
    // a shell default (`${API_TOKEN:-…}`) is read as the value it is
    const value = literal(written)
    const secretValue =
      pair && SECRET_NAME.test(name) && !LOCATION_NAME.test(name) && !LOCATION_VALUE.test(value) && !placeholder(value) && !variableName(value)
    if (secretValue && value.length >= 20 && entropy(value) >= 3.5) found.push('high-entropy-value')
  }
  return found
}

/** A shorter value is no secret worth hiding, and hiding it would take words out of the text ("no space left"). */
const HELD_MIN = 8
const PRIVATE_KEY = /-----BEGIN [^-\n]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [^-\n]*-----|$)/g

/** A held value as a text may show it: as it is, in a URL, in base64, and with or without its spaces (an application password). */
function formsOf(value: string): string[] {
  return [value, value.replace(/\s/g, '')].flatMap(form => {
    const url = encodeURIComponent(form)
    const padded = Buffer.from(form).toString('base64')
    const base64 = [padded, padded.replace(/=+$/, '')]
    return [
      ...[form, url, url.replace(/%[0-9A-F]{2}/g, hex => hex.toLowerCase()), url.replaceAll('%20', '+')],
      ...[...base64, ...base64.map(text => text.replaceAll('+', '-').replaceAll('/', '_'))],
    ]
  })
}

/** Finds a form wherever a line break or a space falls into it. */
const anywhere = (form: string) => new RegExp([...form.replace(/\s/g, '')].map(char => char.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('\\s*'), 'g')

/**
 * `text` for others to read, such as an error's words: without the `held` secrets, in any form a text shows them, and
 * without what looks like one: a private key, a password in an address, a line with a credential in its issuer's format.
 * Cut a text after this, never before: half a secret isn't found.
 */
export function withoutSecrets(text: string, held: readonly string[] = []): string {
  const forms = held.filter(value => value.trim().length >= HELD_MIN).flatMap(value => formsOf(value.trim()))
  // the longest first: a login before the password in it
  const known = [...new Set(forms)].sort((a, b) => b.length - a.length)
  return known
    .reduce((rest, form) => rest.replace(anywhere(form), '***'), text)
    .replace(PRIVATE_KEY, '(a private key was left out)')
    .split(/\r\n?|\n/)
    .map(line => urlPasswords(line, true).reduce((rest, { password }) => rest.replaceAll(`:${password}@`, ':***@'), line))
    .map(line => (credentialsIn(line, true).length ? '(a line with a secret was left out)' : line))
    .join('\n')
}
