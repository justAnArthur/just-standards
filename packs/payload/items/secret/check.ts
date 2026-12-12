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

/** Why the secret expression is weak, or undefined when it reads the environment with no usable fallback. */
function weakness(value: string): string | undefined {
  if (PUBLIC.test(value)) return `\`secret: ${value}\` reads a NEXT_PUBLIC_ variable, which Next inlines into the browser's JavaScript`
  // a variable's name in quotes is no secret: `process.env['PAYLOAD_SECRET']`, `env('PAYLOAD_SECRET')`
  const literal = value.replace(/\[\s*(['"`])[\w-]+\1\s*\]|\(\s*(['"`])[\w-]+\2\s*\)/g, '').match(LITERAL)
  if (literal && ENV.test(value))
    return `\`secret: ${value}\` falls back to a literal: a deploy without the variable signs every token with a secret anyone can read in the repo`
  if (literal) return `\`secret: ${value}\` is written into the code`
}

/**
 * Payload's secret comes from the environment with no literal fallback: Payload signs logins and encrypts with it, so a
 * secret in the repo lets anyone who reads the repo forge an admin's session. An empty fallback (`|| ''`) is fine:
 * Payload refuses to start without a secret.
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
        const weak = weakness(value)
        if (weak) return { fail: `${path}: ${weak}` }
        if (ENV.test(value)) return { pass: `${path} reads the secret from the environment (\`${value}\`), with no literal fallback` }
        // a name: follow it to its definition in the same file
        const name = value.match(/^([A-Za-z_$][\w$]*)/)?.[1]
        const defined = name
          ? code.match(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*(?::[^=]+)?=\\s*([^;\\n]+(?:\\n\\s*(?:\\|\\||\\?\\?)[^;\\n]+)*)`))?.[1]?.trim()
          : undefined
        if (defined) {
          const weakDefined = weakness(defined)
          if (weakDefined) return { fail: `${path}: ${name} = ${weakDefined.replace(/^`secret: /, '`')}` }
          if (ENV.test(defined)) return { pass: `${path} reads the secret from the environment (\`${name} = ${defined}\`), with no literal fallback` }
        }
        unresolved.push(`${path}: \`secret: ${value}\``)
        return { pass: `${path}: the secret comes from \`${value}\`, defined elsewhere` }
      }
    }
    return { na: 'no buildConfig call in the app' }
  })
  if (outcome.state === 'pass' && unresolved.length)
    // `manual` once the engine has it (row 3): until then "couldn't measure", never a pass it didn't check
    return {
      state: 'error',
      evidence: `couldn't read the secret: it comes from a value defined in another file: a person checks it reads the environment with no literal fallback (${unresolved.join('; ')})`,
    }
  return outcome
}
