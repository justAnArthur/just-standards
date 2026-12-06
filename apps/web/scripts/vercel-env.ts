// `bun scripts/vercel-env.ts`: sends the GitHub App's credentials from apps/web/.env.local, and fresh secrets, to the
// linked Vercel project (`vercel link` first), without printing them. TEST_SIGN_IN_SECRET goes to Preview only.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const file = Bun.file(join(import.meta.dir, '..', '.env.local'))
const local = Object.fromEntries(
  (await file.text())
    .split('\n')
    .map(line => line.match(/^([A-Z_]+)=(.*)$/))
    .filter(match => match !== null)
    .map(match => [match[1], match[2]!.replace(/^"|"$/g, '').replace(/\\n/g, '\n')]),
)
const fresh = () => randomBytes(32).toString('base64')
const ALL = ['production', 'preview', 'development']

const values: [string, string, string[]][] = [
  ...['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_PRIVATE_KEY']
    .filter(name => local[name])
    .map((name): [string, string, string[]] => [name, local[name]!, ALL]),
  ['BETTER_AUTH_SECRET', fresh(), ['production']],
  ['BETTER_AUTH_SECRET', fresh(), ['preview', 'development']],
  ['OAUTH_PROXY_SECRET', fresh(), ALL],
  ['TEST_SIGN_IN_SECRET', fresh(), ['preview']],
]

for (const [name, value, targets] of values) {
  for (const target of targets) {
    const add = Bun.spawn(['vercel', 'env', 'add', name, target, '--force'], { stdin: new Blob([value]), stdout: 'ignore', stderr: 'pipe' })
    const code = await add.exited
    console.log(code === 0 ? `set ${name} (${target})` : `failed ${name} (${target}): ${await new Response(add.stderr).text()}`)
  }
}
