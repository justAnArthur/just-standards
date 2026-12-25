// `bun engine/cli/npm-latest.ts <checkout> <file>`: writes the latest versions of the checkout's private-registry
// dependencies (GitHub Packages) to <file>, merged with what it holds, for STANDARDS_NPM_LATEST. Asked with
// NODE_AUTH_TOKEN. A sandbox run runs it before the checks, so the packages token goes to this step and the install
// alone, never to the checks' process or to a program from the checked repo.
import '../core/env/started-in.ts'
import { env } from '../core/env/index.ts'
import { prefetchScoped } from 'just-standards/sdk/npm'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) {
  console.error('usage: npm-latest.ts <checkout> <file>')
  process.exit(2)
}
const token = env().NODE_AUTH_TOKEN
if (!token) process.exit(0)
const before = await Bun.file(out)
  .json()
  .catch(() => ({}))
const found = await prefetchScoped(dir, token)
await Bun.write(out, `${JSON.stringify({ ...before, ...found }, null, 2)}\n`)
console.error(`read the latest version of ${Object.keys(found).length} private ${Object.keys(found).length === 1 ? 'package' : 'packages'}`)
