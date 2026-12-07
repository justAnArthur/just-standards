import type { Context } from 'just-standards/sdk'
import { closing, codeLines, configFiles, configText, hasDirective, lineAt, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** A NEXT_PUBLIC_ name that says secret. Publishable keys, Mapbox's public tokens and site keys are public by design. */
const SECRET_NAME =
  /\bNEXT_PUBLIC_(?![A-Z0-9_]*(PUBLISHABLE|MAPBOX|PUBLIC_TOKEN|SITE_KEY))[A-Z0-9_]*(SECRET|PASSWORD|PASSWD|PRIVATE|SERVICE_ROLE|TOKEN)[A-Z0-9_]*\b/
/** Tracked env templates and the files that set env vars for a build. */
const ENV_FILE = /(^|\/)(\.env[\w.-]*|[\w.-]*\.env|Dockerfile|docker-compose[\w.-]*\.ya?ml|vercel\.json)$/
/** Set by Next for every bundle. */
const BUILT_IN = new Set(['NODE_ENV', 'NEXT_RUNTIME', '__NEXT_ROUTER_BASEPATH'])
const ENV_READ = /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)/g

/** The names next.config's `env` option inlines into every bundle. */
function inlined(config: string) {
  const code = withoutComments(config)
  const names = new Set<string>()
  for (const match of code.matchAll(/(^|[\s,{])env\s*:\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const block = code.slice(open + 1, closing(code, open))
    for (const [, name] of block.matchAll(/(?:^|[\s,{])['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*:/g)) names.add(name as string)
  }
  return names
}

/** A name that says secret, prefixed or not. */
const secretName = (name: string) => /SECRET|PASSWORD|PASSWD|PRIVATE|SERVICE_ROLE|TOKEN/.test(name) && !/PUBLISHABLE|MAPBOX|PUBLIC_TOKEN|SITE_KEY/.test(name)

/** Values that are secrets whatever they are called: live and test API keys, personal access tokens, private keys. */
const SECRET_VALUE =
  /\b(sk_(live|test)_\w{10,}|rk_live_\w{10,}|whsec_\w{10,}|ghp_\w{20,}|gho_\w{20,}|github_pat_\w{20,}|xox[abposr]-[\w-]{10,}|AKIA[0-9A-Z]{16}|sk-(ant-|proj-)?[\w-]{20,}|SG\.[\w-]{16,}\.[\w-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY/

/** A JWT whose payload says it is a service-role key (Supabase's anon JWT is public by design, the service role isn't). */
function serviceRoleJwt(value: string) {
  for (const [, payload] of value.matchAll(/\beyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    try {
      if (/service_role/.test(Buffer.from(payload as string, 'base64url').toString())) return true
    } catch {
      // not base64: not a JWT
    }
  }
  return false
}

const secretValue = (value: string) => SECRET_VALUE.test(value) || serviceRoleJwt(value)

/**
 * A NEXT_PUBLIC_ variable, or one next.config's `env` inlines, given a secret's value: a secret-looking literal, or
 * another variable whose name says secret (`NEXT_PUBLIC_FOO=$STRIPE_SECRET_KEY`, a public name set from a secret-named env var in next.config).
 */
function publishedSecrets(path: string, text: string, envFile: boolean, inlinedNames: Set<string>) {
  const hits: string[] = []
  const assignments = envFile
    ? text.split('\n').flatMap((raw, i) => {
        const found = raw.replace(/^\s*#.*$|\s#.*$/, '').match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*[=:]\s*(.*)$/)
        return found ? [{ line: i + 1, name: found[1] as string, value: found[2] as string }] : []
      })
    : [...text.matchAll(/\b([A-Za-z_]\w*)['"]?\s*(?::|=(?![=>]))\s*([^,;{}\n]+)/g)].map(match => ({
        line: lineAt(text, match.index),
        name: match[1] as string,
        value: match[2] as string,
      }))
  for (const { line, name, value } of assignments) {
    if (!(name.startsWith('NEXT_PUBLIC_') || inlinedNames.has(name))) continue
    const from = [...value.matchAll(/process\.env\.(\w+)|process\.env\[\s*['"](\w+)['"]\s*\]|\$\{?([A-Za-z_]\w*)/g)].map(
      match => match[1] ?? match[2] ?? match[3],
    )
    const secretFrom = from.find(other => other && secretName(other))
    if (secretFrom) hits.push(`${path}:${line} (${name} takes ${secretFrom}: a secret in the browser bundle)`)
    else if (secretValue(value)) hits.push(`${path}:${line} (${name} holds a secret's value: it is in the browser bundle)`)
  }
  return hits
}

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const hits: string[] = []

    const env = inlined(await configText(app, co))
    for (const file of await configFiles(app, co)) {
      // next.config's env option inlines every name it lists, whatever the prefix
      for (const name of inlined(file.text)) if (secretName(name)) hits.push(`${file.path} (env.${name} inlines a secret into every bundle)`)
    }
    for (const path of app.files.filter(path => ENV_FILE.test(path))) hits.push(...publishedSecrets(path, (await co.read(path)) ?? '', true, env))
    for (const path of source(app.files, /\.(tsx|jsx|ts|js|mjs|cjs|mts)$/)) {
      const text = withoutComments((await co.read(path)) ?? '')
      if (/NEXT_PUBLIC_|\benv\s*:/.test(text)) hits.push(...publishedSecrets(path, text, false, env))
    }
    const code = source(app.files, /\.(tsx|jsx|ts|js|mjs|cjs|mts)$/)
    for (const path of [...code, ...app.files.filter(path => ENV_FILE.test(path))]) {
      const text = (await co.read(path)) ?? ''
      // in env files a `#` starts the comment
      const lines = ENV_FILE.test(path)
        ? text.split('\n').flatMap((line, i) => (SECRET_NAME.test(line.replace(/#.*/, '')) ? [i + 1] : []))
        : codeLines(text, SECRET_NAME)
      for (const line of lines) hits.push(`${path}:${line} (${text.split('\n')[line - 1]?.match(SECRET_NAME)?.[0]} is a secret in the browser bundle)`)
    }
    for (const path of code.filter(path => /\.(tsx|jsx|js|ts)$/.test(path))) {
      const text = (await co.read(path)) ?? ''
      if (!text.includes('process.env') || !hasDirective(text, /^use client$/)) continue
      const stripped = withoutComments(text)
      for (const match of stripped.matchAll(ENV_READ)) {
        const name = match[1] as string
        if (name.startsWith('NEXT_PUBLIC_') || BUILT_IN.has(name) || env.has(name)) continue
        hits.push(`${path}:${lineAt(stripped, match.index)} (${name} is empty in a Client Component)`)
      }
    }
    if (hits.length > 0) return { fail: `environment variables on the wrong side: ${listed(hits)}` }
    return { pass: 'no secret is NEXT_PUBLIC_, and Client Components read only NEXT_PUBLIC_ variables' }
  })
