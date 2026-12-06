import { basename } from 'node:path'
import type { Context } from 'just-standards/sdk'
import { functionSpan } from 'just-standards/sdk/next'
import { perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const MIGRATION = /(^|\/)migrations\/(?!index\.)[^/]+\.(ts|js)$/
/** SQL adapters, whose `migrate:create` writes a schema snapshot (`<name>.json`) beside each migration. */
const SQL_ADAPTER = /^@payloadcms\/db-(postgres|vercel-postgres|sqlite|d1-sqlite)$/
/** Where a deploy runs commands: CI workflows, Dockerfiles, the host's build settings. */
const DEPLOY_FILE =
  /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|vercel\.json|netlify\.toml|Procfile|nixpacks\.toml|railway\.json|fly\.toml|\.justactions\.yml)$/
const MIGRATE = /\bpayload\s+migrate(?!:)(\s|$|&|;|")/
/** The scripts a deploy runs: build, and what hosts start with. */
const ENTRY_SCRIPTS = ['build', 'vercel-build', 'deploy', 'start', 'postbuild', 'prebuild', 'predeploy', 'release']

/** Whether `up` does something: a body with a statement, not `{}` or a comment. */
function doesSomething(code: string) {
  const at = code.search(/\bup\b\s*[(:=]|function\s+up\b/)
  if (at < 0) return false
  const span = functionSpan(code, at)
  if (!span) return false
  const body = code
    .split('\n')
    .slice(span[0] - 1, span[1])
    .join('\n')
  const inner = body.slice(body.indexOf('{', body.indexOf(')')) + 1, body.lastIndexOf('}'))
  return /\w/.test(inner)
}

/** The scripts reachable from the deploy's entry scripts, following `npm|pnpm|bun|yarn run <name>`, `&&` chains and pre/post hooks. */
function deployScripts(scripts: Record<string, string>) {
  const seen = new Set<string>()
  const queue = ENTRY_SCRIPTS.filter(name => scripts[name])
  while (queue.length) {
    const name = queue.shift() as string
    if (seen.has(name) || !scripts[name]) continue
    seen.add(name)
    for (const hook of [`pre${name}`, `post${name}`]) if (scripts[hook]) queue.push(hook)
    for (const [, called] of (scripts[name] as string).matchAll(/\b(?:npm|pnpm|bun|yarn)\s+(?:run\s+)?([\w:.-]+)/g)) queue.push(called as string)
  }
  return [...seen]
}

export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const config = withoutComments(app.config?.text ?? '')
    if (/\bpush\s*:\s*true\b/.test(config)) return { fail: `${app.config?.path} turns push on: Payload alters the database from whatever code boots` }
    const migrations = app.files.filter(path => MIGRATION.test(path))
    if (migrations.length === 0) return { fail: 'no migrations folder is committed' }

    const problems: string[] = []
    const real: string[] = []
    for (const path of migrations) if (doesSomething(withoutComments((await co.read(path)) ?? ''))) real.push(path)
    if (real.length === 0) problems.push(`the ${migrations.length} migration file(s) change nothing (an empty up())`)
    if (Object.keys(app.deps).some(name => SQL_ADAPTER.test(name))) {
      const unsnapshotted = migrations.filter(path => !app.files.includes(path.replace(/\.(ts|js)$/, '.json')))
      if (unsnapshotted.length)
        problems.push(`${unsnapshotted.map(path => basename(path)).join(', ')} has no schema snapshot beside it: write migrations with payload migrate:create`)
    }
    const index = app.files.find(path => /(^|\/)migrations\/index\.(ts|js)$/.test(path))
    if (index) {
      const text = (await co.read(index)) ?? ''
      const unlisted = migrations.filter(path => !text.includes(basename(path).replace(/\.(ts|js)$/, '')))
      if (unlisted.length) problems.push(`${index} doesn't list ${unlisted.map(path => basename(path)).join(', ')}`)
    }

    let scripts: Record<string, string> = {}
    try {
      scripts =
        (JSON.parse((await co.read(app.root ? `${app.root}/package.json` : 'package.json')) ?? '{}') as { scripts?: Record<string, string> }).scripts ?? {}
    } catch {
      // an unreadable package.json has no scripts
    }
    const prod = /\bprodMigrations\s*:\s*(?!\[\s*\]|undefined|false|null)\w/.test(config)
    const inScripts = deployScripts(scripts).find(name => MIGRATE.test(scripts[name] as string))
    let inDeploy: string | undefined
    for (const path of co.files.filter(path => DEPLOY_FILE.test(path))) if (MIGRATE.test((await co.read(path)) ?? '')) inDeploy = path
    const runs = prod ? 'prodMigrations' : inScripts ? `the ${inScripts} script` : inDeploy
    if (!runs) problems.push('nothing the deploy runs applies them: no prodMigrations, and no build or deploy script (or CI, Dockerfile) runs payload migrate')

    if (problems.length) return { fail: problems.join('; ') }
    return { pass: `${migrations.length} committed migrations (${real.length} with changes), run on deploy by ${runs}` }
  })
