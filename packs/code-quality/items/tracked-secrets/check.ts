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
const SKIP =
  /(^|\/)(node_modules|vendor)\/|(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|composer\.lock|Cargo\.lock)$|\.min\.[cm]?js$|\.(png|jpe?g|gif|webp|avif|ico|pdf|woff2?|ttf|mp4|webm|zip|gz)$/i
/** Names that hold a credential. */
const SECRET_NAME = /(secret|token|passw(or)?d|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key|client[_-]?secret|signing[_-]?key|webhook)/i
/** Values that say they are not a real one. */
const PLACEHOLDER = /^(x+|\*+|\.+|-+|0+)$|your|example|changeme|change[_-]?me|placeholder|replace|dummy|sample|todo|fixme|redacted|<|>|\$\{|\{\{|process\.env/i
const ALLOWED = /gitleaks:allow|standards:allow-secret/

/** Shannon entropy in bits per character. */
export function entropy(value: string) {
  const counts = new Map<string, number>()
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1)
  return [...counts.values()].reduce((sum, n) => sum - (n / value.length) * Math.log2(n / value.length), 0)
}

/** A database URL with a password, to a host that isn't the developer's own machine or a compose service. */
const DB_URL = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^:\s/'"@]+:([^@\s'"]+)@([^/:\s'"]+)/
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|db|database|postgres|mysql|mongo|redis|host\.docker\.internal)$/

/** What on one line looks like a secret, by rule id; never the value. */
export function secretsIn(line: string, config: boolean): string[] {
  if (ALLOWED.test(line)) return []
  const found = RULES.filter(rule => rule.pattern.test(line)).map(rule => rule.id)
  const db = line.match(DB_URL)
  if (db && !PLACEHOLDER.test(db[1] as string) && !LOCAL_HOST.test(db[2] as string)) found.push('database-url-password')
  if (config && found.length === 0) {
    // NAME=value, NAME: value, "name": "value"
    const pair = line.match(/^\s*(?:export\s+)?["']?([\w.-]+)["']?\s*[:=]\s*["']?([^"'\s,#]+)["']?\s*,?\s*(?:#.*)?$/)
    const [, name = '', value = ''] = pair ?? []
    if (pair && SECRET_NAME.test(name) && value.length >= 20 && !PLACEHOLDER.test(value) && entropy(value) >= 3.5) found.push('high-entropy-value')
  }
  return found
}

/** No credential in any tracked file: provider formats everywhere, high-entropy secret values in config files (.env.example included). */
export default async function trackedSecrets(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const candidates = co.files.filter(path => !SKIP.test(path))
  const files = co.local ? candidates : candidates.filter(path => CONFIG.test(path)).slice(0, REMOTE_MAX)
  const hits: string[] = []
  for (const path of files) {
    const text = await co.read(path)
    if (text === undefined || text.includes('\0')) continue
    const config = CONFIG.test(path)
    for (const [i, line] of text.split('\n').entries()) {
      if (line.length > 2000) continue
      for (const rule of secretsIn(line, config)) hits.push(`${rule} in ${path}:${i + 1}`)
    }
  }
  const scope = co.local ? `${files.length} tracked files` : `${files.length} config files (a remote checkout: give the asset a path to scan every file)`
  if (hits.length) return { state: 'fail', evidence: `${hits.length} secrets in ${scope} of ${co.where}: ${listed(hits, SHOWN)}` }
  return { state: 'pass', evidence: `no secret in ${scope} of ${co.where}` }
}
