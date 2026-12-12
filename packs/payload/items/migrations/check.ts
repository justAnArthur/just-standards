import { basename, normalize } from 'node:path'
import type { Context } from 'just-standards/sdk'
import { functionSpan } from 'just-standards/sdk/next'
import { withoutComments } from 'just-standards/sdk/payload'
import { perPayloadAppOrNa } from '../../apps.ts'

const MIGRATION = /(^|\/)migrations\/(?!index\.)[^/]+\.(ts|js)$/
/** SQL adapters, whose `migrate:create` writes a schema snapshot (`<name>.json`) beside each schema migration. */
const SQL_ADAPTER = /^@payloadcms\/db-(postgres|vercel-postgres|sqlite|d1-sqlite)$/
/** Where a deploy runs commands: CI workflows, Dockerfiles, the host's build settings. */
const DEPLOY_FILE =
  /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|vercel\.json|netlify\.toml|Procfile|nixpacks\.toml|railway\.json|fly\.toml|\.justactions\.yml)$/
const MIGRATE = /\bpayload\s+migrate(?!:)(\s|$|&|;|["'`])/
/** A package script a deploy file runs: `pnpm db:migrate`, `npm run migrate`, `yarn workspace web migrate`. */
const RUNS_SCRIPT = /\b(?:npm|pnpm|bun|yarn)\s+(?:--?[\w-]+(?:[= ]\S+)?\s+)*(?:run\s+)?([\w:.-]+)/g
const MONGO_ADAPTER = '@payloadcms/db-mongodb'
/** A wrapper script that runs `payload migrate` itself: `spawn('pnpm', ['exec', 'payload', 'migrate'])`. */
const SPAWNS_MIGRATE = /['"`]payload['"`]\s*,\s*['"`]migrate['"`]/
/** A package script that runs a local file: `node scripts/migrate-locked.mjs`. */
const RUNS_FILE = /\b(?:node|bun|tsx|ts-node|deno\s+run)\s+(?:--?[\w-]+(?:=\S+)?\s+)*(\.{0,2}\/?[\w./-]+\.[cm]?[jt]s)\b/g
/**
 * A statement that changes the schema, as `migrate:create` writes it (`db.execute(sql`...`)`) or by hand. Upper case
 * only, as SQL is written, so prose in a data migration ("create a table of prices") isn't mistaken for it.
 */
const DDL =
  /\b(?:(?:CREATE|ALTER|DROP)\s+(?:UNIQUE\s+)?(?:TABLE|TYPE|INDEX|SCHEMA|SEQUENCE|VIEW|MATERIALIZED\s+VIEW)|(?:ADD|DROP|RENAME|ALTER)\s+COLUMN|RENAME\s+TO|ADD\s+CONSTRAINT|ADD\s+VALUE)\b/
/** The scripts a deploy runs: build, what hosts start with, and the `ci` script a host's build command runs. */
const ENTRY_SCRIPTS = ['build', 'vercel-build', 'deploy', 'start', 'postbuild', 'prebuild', 'predeploy', 'release', 'ci']

/** The text of function `name`'s body (`up`, `down`), or undefined when the file has none. */
function functionBody(code: string, name: string) {
  const at = code.search(new RegExp(`\\b${name}\\b\\s*[(:=]|function\\s+${name}\\b`))
  if (at < 0) return undefined
  const span = functionSpan(code, at)
  if (!span) return undefined
  const body = code
    .split('\n')
    .slice(span[0] - 1, span[1])
    .join('\n')
  return body.slice(body.indexOf('{', body.indexOf(')')) + 1, body.lastIndexOf('}'))
}

/** Whether `up` does something: a body with a statement, not `{}` or a comment. */
const doesSomething = (code: string) => /\w/.test(functionBody(code, 'up') ?? '')

/** Whether the migration changes the schema: DDL anywhere but in `down`. One that only writes content needs no snapshot. */
function changesSchema(code: string) {
  const down = functionBody(code, 'down')
  return DDL.test(down ? code.replace(down, '') : code)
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
  perPayloadAppOrNa(ctx, async (app, co) => {
    const config = withoutComments(app.config?.text ?? '')
    // MongoDB has no schema to push: migrations there only reshape existing data, when a change needs it
    if (app.deps[MONGO_ADAPTER] && !Object.keys(app.deps).some(name => SQL_ADAPTER.test(name))) return { na: 'MongoDB (no SQL schema to migrate)' }
    // `push` is not checked: the SQL adapters push only when NODE_ENV isn't production, so it never touches production
    const migrations = app.files.filter(path => MIGRATION.test(path))
    if (migrations.length === 0) return { fail: 'no migrations folder is committed' }

    const problems: string[] = []
    const real: string[] = []
    const schema: string[] = []
    for (const path of migrations) {
      const code = withoutComments((await co.read(path)) ?? '')
      if (doesSomething(code)) real.push(path)
      if (changesSchema(code)) schema.push(path)
    }
    if (real.length === 0) problems.push(`the ${migrations.length} migration file(s) change nothing (an empty up())`)
    if (Object.keys(app.deps).some(name => SQL_ADAPTER.test(name))) {
      const unsnapshotted = schema.filter(path => !app.files.includes(path.replace(/\.(ts|js)$/, '.json')))
      if (unsnapshotted.length)
        problems.push(
          `${unsnapshotted.map(path => basename(path)).join(', ')} changes the schema but has no schema snapshot beside it: write schema migrations with payload migrate:create`,
        )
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
    /** Whether a script runs `payload migrate`, itself or through a file it runs that spawns it. */
    const migrates = async (command: string) => {
      if (MIGRATE.test(command)) return true
      for (const [, file] of command.matchAll(RUNS_FILE)) {
        const text = withoutComments((await co.read(app.root ? `${app.root}/${normalize(file as string)}` : normalize(file as string))) ?? '')
        if (MIGRATE.test(text) || SPAWNS_MIGRATE.test(text)) return true
      }
      return false
    }
    let inScripts: string | undefined
    for (const name of deployScripts(scripts)) if (!inScripts && (await migrates(scripts[name] as string))) inScripts = name
    let inDeploy: string | undefined
    for (const path of co.files.filter(path => DEPLOY_FILE.test(path))) {
      const text = (await co.read(path)) ?? ''
      // directly, or through a package script the file runs (`pnpm db:migrate` → `payload migrate`)
      const viaScript = [...text.matchAll(RUNS_SCRIPT)].map(match => match[1] as string).find(name => scripts[name] && MIGRATE.test(scripts[name] as string))
      if (MIGRATE.test(text) || viaScript) inDeploy = viaScript ? `${path} (the ${viaScript} script)` : path
    }
    const runs = prod ? 'prodMigrations' : inScripts ? `the ${inScripts} script` : inDeploy
    if (!runs) problems.push('nothing the deploy runs applies them: no prodMigrations, and no build or deploy script (or CI, Dockerfile) runs payload migrate')

    if (problems.length) return { fail: problems.join('; ') }
    return { pass: `${migrations.length} committed migrations (${real.length} with changes), run on deploy by ${runs}` }
  })
