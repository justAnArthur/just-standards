import type { Context, Outcome } from 'just-standards/sdk'
import { codeOf, withoutComments } from 'just-standards/sdk/payload'
import { callArgs, perPayloadAppOrNa } from '../../apps.ts'

/** The value after the config's own `secret:` key (or the `secret` shorthand), up to the next key or the block's end. */
function secretOf(block: string) {
  const keyed = block.match(/[{,]\s*secret\s*:\s*([^,}\n]+(?:\n\s*(?:\|\||\?\?)[^,}\n]+)*)/)
  if (keyed) return keyed[1]!.trim()
  if (/[{,]\s*secret\s*[,}]/.test(block)) return 'secret'
}

/** A non-empty string literal: a secret written into the code, or a fallback every deploy without the variable shares. */
const LITERAL = /(['"`])(?!\1)((?:(?!\1).)+)\1/
/** The value reads the environment: `process.env.X`, `env.X`, `env('X')`, `Bun.env.X`, `import.meta.env.X`. */
const ENV = /\b(process\.env|Bun\.env|import\.meta\.env|env)\b|\bget\w*Env\w*\s*\(/
const PUBLIC = /\bNEXT_PUBLIC_\w+/

/** Reading the environment, and words that name no value: what's left of an expression once these are gone are its identifiers. */
const ENV_READ = /\b(?:process\.env|Bun\.env|import\.meta\.env|env)(?:\.\w+|\[\s*(['"`])[\w-]+\1\s*\])|\b(?:get\w*Env\w*|env)\s*\(\s*(['"`])[\w-]+\2\s*\)/g
const NO_VALUE = new Set(['as', 'string', 'String', 'undefined', 'null', 'satisfies'])

/** The identifiers an expression reads besides the environment: `FALLBACK` in `process.env.S || FALLBACK`. */
const identifiersOf = (value: string) =>
  [
    ...new Set(
      value
        .replace(ENV_READ, '')
        .replace(/(['"`])(?:(?!\1).)*\1/g, '')
        .match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? [],
    ),
  ].filter(name => !NO_VALUE.has(name))

/** A same-file `const|let|var name = …` definition, with `||`/`??` lines that continue it. */
const definitionOf = (code: string, name: string) =>
  code
    .match(new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*([^;\\n]+(?:\\n\\s*(?:\\|\\||\\?\\?)[^;\\n]+)*)`))?.[1]
    ?.trim()

/**
 * The expression with every identifier replaced by its same-file definition, followed to the end; the names with
 * none (an import, a parameter, a call) are `unresolved`.
 */
function expand(value: string, code: string, seen = new Set<string>()): { expanded: string; unresolved: string[] } {
  const unresolved: string[] = []
  let expanded = value
  for (const name of identifiersOf(value)) {
    const defined = seen.has(name) ? undefined : definitionOf(code, name)
    if (defined === undefined) {
      unresolved.push(name)
      continue
    }
    const inner = expand(defined, code, new Set([...seen, name]))
    unresolved.push(...inner.unresolved)
    expanded = expanded.replace(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'), `(${inner.expanded})`)
  }
  return { expanded, unresolved }
}

/** Why the secret expression is weak, or undefined when it reads the environment with no usable fallback. */
function weakness(value: string): string | undefined {
  if (PUBLIC.test(value)) return `\`secret: ${value}\` reads a NEXT_PUBLIC_ variable, which Next inlines into the browser's JavaScript`
  // a variable's name in quotes is no secret: `process.env['PAYLOAD_SECRET']`, `env('PAYLOAD_SECRET')`
  const literal = value.replace(ENV_READ, '').match(LITERAL)
  if (literal && ENV.test(value))
    return `\`secret: ${value}\` falls back to a literal: a deploy without the variable signs every token with a secret anyone can read in the repo`
  if (literal) return `\`secret: ${value}\` is written into the code`
}

/**
 * Payload's secret comes from the environment with no literal fallback: Payload signs logins and encrypts with it, so a
 * secret in the repo lets anyone who reads the repo forge an admin's session. An empty fallback (`|| ''`) is fine:
 * Payload refuses to start without a secret. Every name the value reads is followed to its definition in the same file.
 */
export default async function secret(ctx: Context): Promise<Outcome> {
  const unresolved: string[] = []
  const outcome = await perPayloadAppOrNa(ctx, async (app, co) => {
    const files = app.config ? [app.config.path, ...codeOf(app).filter(path => path !== app.config!.path)] : codeOf(app)
    for (const path of files) {
      const code = withoutComments((await co.read(path)) ?? '')
      for (const call of callArgs(code, /buildConfig/)) {
        const value = secretOf(call.block)
        if (value === undefined) return { fail: `${path}: buildConfig sets no secret` }
        const { expanded, unresolved: names } = expand(value, code)
        const shown = expanded === value ? `\`secret: ${value}\`` : `\`secret: ${value}\` (\`${expanded}\`)`
        const weak = weakness(expanded)
        if (weak) return { fail: `${path}: ${weak.replace(`\`secret: ${expanded}\``, shown)}` }
        if (names.length) {
          unresolved.push(`${path}: ${shown} reads ${names.join(', ')}`)
          return { pass: `${path}: the secret comes from \`${value}\`, defined elsewhere` }
        }
        if (ENV.test(expanded)) return { pass: `${path} reads the secret from the environment (${shown}), with no literal fallback` }
        return { fail: `${path}: ${shown} doesn't read the environment` }
      }
    }
    return { na: 'no buildConfig call in the app' }
  })
  if (outcome.state === 'pass' && unresolved.length)
    // `manual` once the engine has it (row 3): until then "couldn't measure", never a pass it didn't check
    return {
      state: 'error',
      evidence: `couldn't read the secret: it reads a value defined in another file: a person checks it comes from the environment with no literal fallback (${unresolved.join('; ')})`,
    }
  return outcome
}
