import { basename } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { literal, placeholder, realPassword, urlPasswords } from 'just-standards/sdk/secrets'

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|vue|svelte|astro)$/
const NOT_RUNTIME =
  /(\.(test|spec|stories)\.|(^|\/)(playwright|vitest|jest|cypress)\.config\.|\.d\.ts$|(^|\/)(__tests__|tests?|e2e|fixtures?|node_modules|dist|vendor|public)\/|(^|\/)\.)/
const EXAMPLE = /^(\.env(\.[\w-]+)*\.(example|sample|template|dist)|\.env\.(example|sample|template)(\.[\w-]+)*|(example|sample)\.env)$/

const READS = [
  /\b(?:process\.env|import\.meta\.env|Bun\.env)\.([A-Za-z_]\w*)/g,
  /\b(?:process\.env|import\.meta\.env|Bun\.env)\[\s*['"`]([A-Za-z_]\w*)['"`]\s*\]/g,
  /\bDeno\.env\.get\(\s*['"`]([A-Za-z_]\w*)['"`]/g,
]
const DESTRUCTURED = /\{([^{}]+)\}\s*=\s*(?:process\.env|import\.meta\.env|Bun\.env)\b/g
/** A read by a computed name (`process.env[key]`, `Deno.env.get(name)`): a variable is read, but which can't be listed. */
const COMPUTED =
  /\b(?:(?:process\.env|import\.meta\.env|Bun\.env)\[\s*(?!['"`][A-Za-z_]\w*['"`]\s*\])[^\]]+\](?!\s*=(?!=))|Deno\.env\.get\(\s*(?!['"`])[^)]+\))/g
const WRITES = /\b(?:process\.env|Bun\.env)\.([A-Za-z_]\w*)\s*(?:=(?!=)|\?\?=|\|\|=)/g

/** Set by Node, CI, the host or the bundler, never by the repo's own config. */
const PROVIDED =
  /^(NODE_ENV|CI|HOME|PATH|PWD|TMPDIR|SHELL|USER|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_.*|VERCEL|VERCEL_.*|NEXT_PUBLIC_VERCEL_.*|NEXT_RUNTIME|NEXT_PHASE|NEXT_DEPLOYMENT_ID|__NEXT_.*|GITHUB_.*|RUNNER_.*|npm_.*|NETLIFY|CF_PAGES.*)$/
/** `import.meta.env`'s own fields in Vite and Astro. */
const BUNDLER = /^(MODE|DEV|PROD|SSR|BASE_URL|SITE|ASSETS_PREFIX)$/

/** Values that are secrets whatever the name: live and test API keys, access tokens, private keys. */
const SECRET_VALUE =
  /^(sk_(live|test)_\w{10,}|rk_live_\w{10,}|whsec_\w{10,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abposr]-[\w-]{10,}|AKIA[0-9A-Z]{16}|sk-(ant-|proj-)?[\w-]{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|-----BEGIN)/
/** Words that, in an example file, say a value is a local stand-in (`local-test-secret`, `LocalDevelopmentSecretKey`), never a real one. */
const LOCAL = ['local', 'dev', 'test']
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_KEY|ACCESS_KEY|SERVICE_ROLE/

/** A value an example shouldn't hold: a known secret format, or a long random string under a secret's name. */
function realSecret(name: string, written: string) {
  // a shell default (`${STRIPE_KEY:-sk_live_…}`) is read as the value it is
  const value = literal(written)
  // by the value's whole shape, never a word inside it: a random key that spells `your` or `test` is still a key
  if (placeholder(value)) return false
  // a URL's password is judged as tracked-secrets judges it: by itself and the hosts it is written with
  const urls = urlPasswords(value, true)
  if (urls.length > 0) return urls.some(realPassword)
  if (SECRET_VALUE.test(value)) return true
  if (placeholder(value, LOCAL)) return false
  // mostly one character (`GK000…000`, a local emulator's all-zero key) is a blank, not a key
  const most = Math.max(...[...new Set(value)].map(char => value.split(char).length - 1))
  if (most / value.length >= 0.6) return false
  const kinds = [/[a-z]/, /[A-Z]/, /\d/].filter(kind => kind.test(value)).length
  return SECRET_NAME.test(name) && value.length >= 24 && kinds >= 2 && !/^(.)\1+$/.test(value)
}

export default async function envExample(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  if (!co.local)
    return { state: 'error', evidence: `this check reads every source file and needs a local checkout: give the asset a path (${co.where} has none)` }

  const reads = new Map<string, string>()
  const written = new Set<string>()
  const computed: string[] = []
  for (const path of co.files.filter(path => CODE.test(path) && !NOT_RUNTIME.test(path))) {
    const text = (await co.read(path)) ?? ''
    const at = (index: number) => `${path}:${text.slice(0, index).split('\n').length}`
    const note = (name: string, index: number) => !reads.has(name) && reads.set(name, at(index))
    for (const pattern of READS)
      for (const match of text.matchAll(pattern)) {
        const name = match[1] as string
        if (!(pattern === READS[0] && match[0].startsWith('import.meta.env') && BUNDLER.test(name))) note(name, match.index)
      }
    for (const match of text.matchAll(DESTRUCTURED)) {
      for (const part of (match[1] as string).split(',')) {
        const name = part
          .split(/[:=]/)[0]
          ?.trim()
          .replace(/^\.\.\./, '')
        if (name && /^[A-Za-z_]\w*$/.test(name)) note(name, match.index)
      }
    }
    for (const match of text.matchAll(WRITES)) written.add(match[1] as string)
    for (const match of text.matchAll(COMPUTED)) computed.push(at(match.index))
  }
  const needed = [...reads].filter(([name]) => !PROVIDED.test(name) && !written.has(name))
  // variables are read, but only by computed names: which ones can't be listed, so it can't be measured
  if (needed.length === 0 && computed.length > 0)
    return {
      state: 'error',
      evidence: `couldn't list the variables the code reads: it reads them only by a computed name (${computed.slice(0, 5).join(', ')}${computed.length > 5 ? ` and ${computed.length - 5} more` : ''}); nothing was measured`,
    }
  // nothing to list: the item doesn't apply, and a pass would claim an example it never checked
  if (needed.length === 0) return { state: 'na', evidence: 'the code reads no environment variables of its own' }

  const examples = co.files.filter(path => EXAMPLE.test(basename(path)))
  const shown = (list: [string, string][]) =>
    list
      .slice(0, 8)
      .map(([name, at]) => `${name} (${at})`)
      .join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '')
  if (examples.length === 0) return { state: 'fail', evidence: `no .env.example; the code reads ${shown(needed)}` }

  const listed = new Set<string>()
  const leaked: string[] = []
  for (const path of examples) {
    const text = (await co.read(path)) ?? ''
    for (const [, name] of text.matchAll(/^\s*#?\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)) listed.add(name as string)
    // a commented-out value is published all the same; an empty value never runs on into the next line
    for (const [, name, value] of text.matchAll(/^[ \t]*#?[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*['"]?([^'"\s#]*)/gm))
      if (realSecret(name as string, value as string)) leaked.push(`${name} (${path})`)
  }
  // a variable with a default, or one an optional feature reads, is listed too: the example is where a reader learns it exists
  const missing = needed.filter(([name]) => !listed.has(name))
  const problems = [
    ...(missing.length > 0 ? [`${examples.join(', ')} misses ${shown(missing)}`] : []),
    // an example that is a copy of the real .env lists every name and publishes every secret
    ...(leaked.length > 0 ? [`the example holds what look like real secrets, not placeholders: ${leaked.slice(0, 8).join(', ')}`] : []),
  ]
  if (problems.length > 0) return { state: 'fail', evidence: problems.join('; ') }
  // the named ones are listed, but which variables a computed read takes can't be: a person checks those, never a pass
  if (computed.length > 0)
    return {
      state: 'manual',
      evidence: `${examples.join(', ')} lists the ${needed.length} variables the code reads by name; a person checks it also lists those it reads by a computed name (${computed.slice(0, 5).join(', ')}${computed.length > 5 ? ` and ${computed.length - 5} more` : ''})`,
    }
  return { state: 'pass', evidence: `${examples.join(', ')} lists all ${needed.length} variables the code reads` }
}
