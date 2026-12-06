// `bun scripts/vercel-env.ts [--rotate]`: sends the GitHub App's credentials from apps/web/.env.local, and fresh
// secrets, to the linked Vercel project (`vercel link` first), without printing them.
//
// - Variables already set are left alone unless --rotate: a new BETTER_AUTH_SECRET signs everyone out and makes the
//   stored (encrypted) GitHub tokens unreadable.
// - Nothing goes to Development: a laptop runs on PGlite with its own .env.local.
// - BETTER_AUTH_SECRET differs between Production and Preview, so tokens copied into a preview's Neon branch stay
//   unreadable there. TEST_SIGN_IN_SECRET goes to Preview only.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values: flags } = parseArgs({ options: { rotate: { type: 'boolean', default: false } } })
const local = Object.fromEntries(
  (await Bun.file(join(import.meta.dir, '..', '.env.local')).text())
    .split('\n')
    .map(line => line.match(/^([A-Z_]+)=(.*)$/))
    .filter(match => match !== null)
    .map(match => [match[1], match[2]!.replace(/^"|"$/g, '').replace(/\\n/g, '\n')]),
)
const fresh = () => randomBytes(32).toString('base64')
const BOTH = ['production', 'preview']
const APP = ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_PRIVATE_KEY']
const proxy = fresh()

const values: [string, () => string, string[]][] = [
  ...APP.filter(name => local[name]).map((name): [string, () => string, string[]] => [name, () => local[name]!, BOTH]),
  ['BETTER_AUTH_SECRET', fresh, ['production']],
  ['BETTER_AUTH_SECRET', fresh, ['preview']],
  // One value on both sides: production encrypts what the preview decrypts.
  ['OAUTH_PROXY_SECRET', () => proxy, BOTH],
  ['TEST_SIGN_IN_SECRET', fresh, ['preview']],
]

/** The names set in one environment, from `vercel env ls` (names only; values stay hidden). */
async function existing(target: string): Promise<Set<string>> {
  const list = Bun.spawn(['vercel', 'env', 'ls', '--environment', target, '--non-interactive'], { stdout: 'pipe', stderr: 'pipe' })
  const [out, code] = await Promise.all([new Response(list.stdout).text(), list.exited])
  if (code !== 0) throw new Error(`vercel env ls --environment ${target} failed: ${await new Response(list.stderr).text()}`)
  return new Set([...out.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s/gm)].map(match => match[1]!))
}

/**
 * Adds one variable without prompts. Every flag matters: piped into a bare `vercel env add NAME preview`, the value
 * was taken as the answer to "Git branch?" and nothing was stored. `--value` puts it on this machine's command line
 * for the moment the CLI runs; it is never printed.
 */
async function add(name: string, value: string, target: string): Promise<string | undefined> {
  const cli = Bun.spawn(['vercel', 'env', 'add', name, '--environment', target, '--value', value, '--force', '--yes', '--non-interactive'], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
  })
  return (await cli.exited) === 0 ? undefined : await new Response(cli.stderr).text()
}

const present = Object.fromEntries(await Promise.all(BOTH.map(async target => [target, await existing(target)] as const)))
const wanted: [string, string][] = []
for (const [name, value, targets] of values) {
  for (const target of targets) {
    wanted.push([name, target])
    if (present[target]?.has(name) && !flags.rotate && !APP.includes(name)) {
      console.log(`kept ${name} (${target})`)
      continue
    }
    const error = await add(name, value(), target)
    console.log(error ? `failed ${name} (${target}): ${error.trim()}` : `sent ${name} (${target})`)
  }
}

// A zero exit code isn't proof: read the names back and fail loudly on any that isn't there.
const after = Object.fromEntries(await Promise.all(BOTH.map(async target => [target, await existing(target)] as const)))
const missing = wanted.filter(([name, target]) => !after[target]?.has(name))
if (missing.length) {
  console.error(`NOT SET in Vercel: ${missing.map(([name, target]) => `${name} (${target})`).join(', ')}`)
  process.exit(1)
}
console.log(`verified: all ${wanted.length} variables are set`)
