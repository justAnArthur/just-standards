import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'

const SHOWN = 8
/** Read through GitHub's API one file at a time, a remote checkout is scanned in its config files only, up to this many. */
const REMOTE_MAX = 200

/** Credentials by their issuer's format: a match is a secret wherever it is. */
export const RULES: { id: string; pattern: RegExp }[] = [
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

/** Files of settings, where `NAME=value` pairs are read for high-entropy secrets: env files of any name, JSON, YAML, TOML, INI. */
export const CONFIG = /(^|\/)(\.env[^/]*|\.envrc|[^/]*\.(json|jsonc|ya?ml|toml|ini|properties|conf))$/
/**
 * An env file a program loads (`.env`, `.env.local`, `.env_staging`, `apps/web/.env.production`), in any folder,
 * fixtures included: tracked, it is a finding whatever it holds, as its values are the ones in use and can't be told
 * from real ones. Its examples (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`, `.env.local.example`)
 * are read like any config file.
 */
export const ENV_FILE = /(^|\/)\.env([._][^/]*)?$/
const ENV_EXAMPLE = /(^|\/)\.env(\.(example|sample|template|dist)|\.[^/]+\.example)$/
export const envFile = (path: string) => ENV_FILE.test(path) && !ENV_EXAMPLE.test(path)
/** Names in an env file that look like they hold a credential, named in the evidence (never their values). */
const CREDENTIAL_NAME = /secret|token|pass|pwd|key|credential|auth|dsn|private|cert|salt|session|cookie/i
/** The names of an env file's settings that look like credentials and are set (`DB_PASSWORD=…`, not `DB_PASSWORD=`). */
export function credentialNames(text: string) {
  const names = text
    .split('\n')
    .map(line => line.match(/^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(\S.*)?$/))
    .filter((m): m is RegExpMatchArray => !!m?.[2] && !/^["']{2}$/.test(m[2].trim()) && CREDENTIAL_NAME.test(m[1]!))
    .map(m => m[1]!)
  return [...new Set(names)]
}
const SKIP =
  /(^|\/)(node_modules|vendor)\/|(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|composer\.lock|Cargo\.lock)$|\.min\.[cm]?js$|\.(png|jpe?g|gif|webp|avif|ico|pdf|woff2?|ttf|mp4|webm|zip|gz)$/i
/** Names that hold a credential. */
const SECRET_NAME = /(secret|token|passw(or)?d|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key|client[_-]?secret|signing[_-]?key|webhook)/i
/** Values that say they are not a real one. */
const PLACEHOLDER =
  /^(x+|\*+|\.+|-+|0+)$|your|example|changeme|change[_-]?me|placeholder|replace|dummy|sample|todo|fixme|redacted|<|>|\$\{|\{\{|process\.env|^\$\w+$|\{env:/i
/**
 * A value that names a variable (`CROWDIN_PERSONAL_TOKEN`): upper-case words joined by `_`, no run of digits.
 * A base32 seed (`JBSWY3DP…`), an all-caps key or hyphenated words (a passphrase) are not names.
 */
const variableName = (value: string) => /^[A-Z]+(_[A-Z][A-Z0-9]*)+$/.test(value) && !/\d{2}/.test(value)
const ALLOWED = /gitleaks:allow|standards:allow-secret/
/** Names of settings that hold where something is, not a credential: `TOKEN_URL`, `SECRET_NAME`, `API_KEY_PATH`. */
const LOCATION_NAME = /(name|url|uri|path|endpoint|file|dir)$/i
/** Values that are a URL or a file path (`https://…`, `./keys/dev.pem`, `/run/secrets/token`), not a credential. */
const LOCATION_VALUE = /^([a-z][\w+.-]*:\/\/|\.{0,2}\/|~\/)|^[\w.-]+(\/[\w.-]+)+\.\w{1,5}$/i
/** Test fixtures and tests: generated keys and made-up config values live there by design. */
export const FIXTURE = /(^|\/)(fixtures?|__fixtures__|testdata)\/|\.(test|spec)\.[cm]?[jt]sx?$/
/** A word of a note that says a key is made up (`fake`, `dummy-key`, `test_only`): read only in text that can't be base64. */
const MADE_UP_WORD = /^(fake|dummy|example|test|testing|placeholder|sample)([-_.][\w.-]*)?$/i
/** Shannon entropy in bits per character. */
export function entropy(value: string) {
  const counts = new Map<string, number>()
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1)
  return [...counts.values()].reduce((sum, n) => sum - (n / value.length) * Math.log2(n / value.length), 0)
}

/** A database URL with a password, to a host that isn't the developer's own machine or a compose service. */
const DB_URL = /\b(?:postgres(?:ql)?(?:\+\w+)?|mysql(?:\+\w+)?|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^:\s/'"@]*:([^@\s'"]+)@([^/\s'"?#]+)/g
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|db|database|postgres|mysql|mongo|redis|host\.docker\.internal)$/
/** Names reserved for examples and tests (RFC 2606, RFC 6761): no real database answers there. */
const RESERVED_HOST = /^([\w-]+\.)*(example\.(com|net|org)|example|test|invalid|localhost)$/i
/** Passwords that say they are made up. A human one (`Summer2024!`) is not, whatever host it is written with. */
const FAKE_PASSWORD = /^(p|pw|pwd|pass|passw(or)?d|secret|test|testing|user|u|x+|dev|local|fake|dummy|example)$/i
/** Whether every host of a database URL (`a.example.com,b.example.com`) is a reserved name, none a real one. */
export const reservedHosts = (authority: string) => hostsOf(authority).every(host => RESERVED_HOST.test(host))
/** The hosts of a URL's authority after its `@`, without ports: `a:5432,b:5432` is `a` and `b`. */
const hostsOf = (authority: string) => authority.split(',').map(host => host.replace(/:\d*$/, ''))
/** A host written as a blank to fill: `host`, `hostname`, `HOST.neon.tech`, `your-db.example`. */
const PLACEHOLDER_HOST = /^(host|hostname|server|db-host|[A-Z][A-Z0-9_]*(\.[\w-]+)*)$/
/** A made-up credential anywhere: an obvious fake password on reserved or placeholder hosts only. */
const madeUp = (password: string, hosts: string) =>
  FAKE_PASSWORD.test(password) && hostsOf(hosts).every(host => RESERVED_HOST.test(host) || PLACEHOLDER_HOST.test(host))

/** The database URLs on a line whose password may be real: not a placeholder, not local, not an obvious fake on reserved hosts. */
export const passwordUrls = (line: string) =>
  [...line.matchAll(DB_URL)].filter(
    ([, password = '', hosts = '']) => !PLACEHOLDER.test(password) && !hostsOf(hosts).every(host => LOCAL_HOST.test(host)) && !madeUp(password, hosts),
  )

/** What on one line looks like a secret, by rule id; never the value. */
export function secretsIn(line: string, config: boolean): string[] {
  if (ALLOWED.test(line)) return []
  const found = RULES.filter(rule => rule.pattern.test(line)).map(rule => rule.id)
  if (passwordUrls(line).length) found.push('database-url-password')
  if (config && found.length === 0) {
    // NAME=value, NAME: value, "name": "value"; commented out too: a value in the repo is published either way
    const pair = line.match(/^\s*(?:#\s*)?(?:export\s+)?["']?([\w.-]+)["']?\s*[:=]\s*["']?([^"'\s,#]+)["']?\s*,?\s*(?:#.*)?$/)
    const [, name = '', value = ''] = pair ?? []
    const secretValue =
      pair && SECRET_NAME.test(name) && !LOCATION_NAME.test(name) && !LOCATION_VALUE.test(value) && !PLACEHOLDER.test(value) && !variableName(value)
    if (secretValue && value.length >= 20 && entropy(value) >= 3.5) found.push('high-entropy-value')
  }
  return found
}

/**
 * A Firebase web config's `apiKey`: public by design (it names the project to the browser; access is held by
 * Firebase's security rules), so it isn't counted.
 */
export const isFirebaseWebKey = (line: string, text: string) => /\bapiKey\b/.test(line) && /authDomain|firebaseapp\.com|initializeApp/.test(text)

const BASE64 = /^[A-Za-z0-9+/=]*$/
/** How far after its header a PEM block's END is looked for: a 4096-bit RSA key takes about 50 lines, a PGP key more. */
const PEM_LINES = 400

/**
 * One line of a PEM block as a file writes it: the base64 it carries (bare, in quotes joined by `+` or `,`, or in a
 * string opened or closed on another line), or, when it carries none, its text: a comment, a note, a header such as
 * `Proc-Type: 4,ENCRYPTED`.
 */
function pemLine(raw: string): { base64: string } | { text: string } {
  const line = raw.trim().replace(/\\$/, '')
  if (BASE64.test(line)) return { base64: line }
  const quoted: string[] = []
  const rest = line.replace(/(["'`])([A-Za-z0-9+/=]*)\1/g, (_, _quote, body: string) => (quoted.push(body), ''))
  if (quoted.length && /^[\s+,;()]*$/.test(rest)) return { base64: quoted.join('') }
  const open = line.replace(/^[\s+,(]*["'`]/, '').replace(/["'`][\s+,;)]*$/, '')
  return open !== line && BASE64.test(open) ? { base64: open } : { text: open }
}

/** The bytes of a base64 text, undefined when it isn't base64 (wrong characters, length or padding). */
function bytesOf(base64: string) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0 || base64.length === 0) return undefined
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0))
}

/** Whether the bytes are one DER SEQUENCE and nothing else, as every PKCS #1, PKCS #8 and SEC 1 key is. */
function derSequence(bytes: Uint8Array) {
  if (bytes.length < 2 || bytes[0] !== 0x30) return false
  const first = bytes[1] as number
  if (first < 0x80) return 2 + first === bytes.length
  const size = first & 0x7f
  if (size === 0 || size > 4 || bytes.length < 2 + size) return false
  const length = bytes.slice(2, 2 + size).reduce((sum, byte) => sum * 256 + byte, 0)
  return 2 + size + length === bytes.length
}

/** The CRC-24 of OpenPGP's ASCII armor (RFC 9580, section 6.1). */
function crc24(bytes: Uint8Array) {
  let crc = 0xb704ce
  for (const byte of bytes) {
    crc ^= byte << 16
    for (let bit = 0; bit < 8; bit++) {
      crc <<= 1
      if (crc & 0x1000000) crc ^= 0x1864cfb
    }
  }
  return crc & 0xffffff
}

/** Whether a PEM body of this type is a key: the structure its format gives every real one. */
function keyShaped(type: string, base64: string[], texts: string[]) {
  if (type.startsWith('PGP')) {
    // a PGP block ends in its checksum, `=` and four characters, which no base64 line starts with
    const checksum = base64.length > 1 && /^=[A-Za-z0-9+/]{4}$/.test(base64.at(-1) as string) ? (base64.pop() as string) : undefined
    const bytes = bytesOf(base64.join(''))
    if (!bytes || !((bytes[0] as number) & 0x80)) return false
    return checksum === undefined || bytesOf(checksum.slice(1))?.reduce((sum, byte) => sum * 256 + byte, 0) === crc24(bytes)
  }
  const bytes = bytesOf(base64.join(''))
  if (!bytes) return false
  if (type.startsWith('OPENSSH')) return new TextDecoder().decode(bytes.slice(0, 15)) === 'openssh-key-v1\0'
  // an encrypted key of OpenSSL's older format is ciphertext under a `Proc-Type: 4,ENCRYPTED` header: whole cipher blocks
  if (texts.some(text => /^Proc-Type:\s*4,ENCRYPTED/i.test(text))) return bytes.length >= 64 && bytes.length % 8 === 0
  return derSequence(bytes)
}

/**
 * Whether the PEM block that starts at `start` is made up: its body isn't a key (not base64, cut short, not the
 * structure its format gives every key: one DER SEQUENCE, OpenSSH's magic, a PGP packet and its checksum), or a note in
 * it says so (`# fake key`, `"dummy key for tests"`). The note is read only in its text that can't be base64, never in
 * the key's own characters: a real key whose base64 happens to spell `test` is still a key.
 */
export function fakePem(lines: string[], start: number) {
  const [, type = '', after = ''] = (lines[start] ?? '').match(/-----BEGIN ([A-Z ]*PRIVATE KEY(?: BLOCK)?)-----(.*)/) ?? []
  const tail = [after, ...lines.slice(start + 1, start + PEM_LINES)].join('\n')
  const end = tail.indexOf('-----END ')
  if (end === -1) return true
  const parsed = tail
    .slice(0, end)
    .split(/\r?\n|\\r\\n|\\n/)
    .map(pemLine)
  const base64 = parsed.flatMap(line => ('base64' in line && line.base64 ? [line.base64] : []))
  const texts = parsed.flatMap(line => ('text' in line ? [line.text] : []))
  // a note is words apart: a line of base64 has no space in it
  const noted = texts.some(text => /\S\s+\S/.test(text) && text.split(/\s+/).some(word => MADE_UP_WORD.test(word.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ''))))
  return noted || !keyShaped(type, base64, texts)
}

/**
 * Whether the PEM header at `start` has no key after it: a regex or help text that names the header (`.replace(/-----BEGIN
 * PRIVATE KEY-----/, '')`), or a truncated example (`MIIEpAIBAAKCAQEA...`). Unlike `fakePem`, words like "fake" don't
 * count here: outside test fixtures a key that calls itself fake is still a key.
 */
export function headerOnly(lines: string[], start: number) {
  const end = lines.findIndex((line, i) => i > start && /-----END /.test(line))
  const after = lines[start]!.split(/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/)[1] ?? ''
  const body = [after, ...lines.slice(start + 1, end === -1 ? start + 1 : end)].join('').replace(/\s|\\n|["'`+,]/g, '')
  return body.length < 64 || /\.\.\./.test(body)
}

/**
 * No credential in any tracked file: provider formats everywhere, high-entropy secret values in config files
 * (.env.example included), and no env file a program loads (.env, .env.production) tracked at all.
 */
export default async function trackedSecrets(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const candidates = co.files.filter(path => !SKIP.test(path))
  const files = co.local ? candidates : candidates.filter(path => CONFIG.test(path)).slice(0, REMOTE_MAX)
  // every tracked env file a program loads, a remote checkout's too (never cut by REMOTE_MAX), fixtures and vendored folders included, as no-env read them
  const hits: string[] = []
  for (const path of co.files.filter(envFile)) {
    const names = credentialNames((await co.read(path)) ?? '')
    hits.push(`tracked-env-file in ${path}${names.length ? ` (sets ${listed(names, 4, ', ')})` : ''}`)
  }
  const publicKeys: string[] = []
  const fixtures: string[] = []
  const headers: string[] = []
  for (const path of files) {
    const text = await co.read(path)
    if (text === undefined || text.includes('\0')) continue
    const config = CONFIG.test(path)
    const fixture = FIXTURE.test(path)
    const lines = text.split('\n')
    for (const [i, line] of lines.entries()) {
      if (line.length > 2000) continue
      for (const rule of secretsIn(line, config)) {
        const at = `${path}:${i + 1}`
        if (rule === 'google-api-key' && isFirebaseWebKey(line, text)) publicKeys.push(at)
        // a PEM header with no key after it (a regex, help text, a truncated example) holds nothing
        else if (rule === 'private-key' && !fixture && headerOnly(lines, i)) headers.push(at)
        else if (
          fixture &&
          (rule === 'high-entropy-value' ||
            (rule === 'private-key' && fakePem(lines, i)) ||
            // a test's database URL on reserved hosts only: a value no real database answers to
            (rule === 'database-url-password' &&
              passwordUrls(line).every(([, password = '', hosts = '']) => reservedHosts(hosts) || FAKE_PASSWORD.test(password))))
        )
          fixtures.push(at)
        else hits.push(`${rule} in ${at}`)
      }
    }
  }
  const scope = co.local ? `${files.length} tracked files` : `${files.length} config files (a remote checkout: give the asset a path to scan every file)`
  const notes = [
    ...(publicKeys.length ? [`${publicKeys.length} Firebase web apiKey not counted (public by design: ${listed(publicKeys, 2, ', ')})`] : []),
    ...(headers.length ? [`${headers.length} PEM headers with no key after them not counted (${listed(headers, 2, ', ')})`] : []),
    ...(fixtures.length ? [`${fixtures.length} made-up values in test fixtures not counted (${listed(fixtures, 2, ', ')})`] : []),
  ]
  const note = notes.length ? `; ${notes.join('; ')}` : ''
  if (hits.length) return { state: 'fail', evidence: `${hits.length} secrets in ${scope} of ${co.where}: ${listed(hits, SHOWN)}${note}` }
  return { state: 'pass', evidence: `no secret in ${scope} of ${co.where}${note}` }
}
