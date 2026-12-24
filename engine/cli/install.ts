// `bun engine/cli/install.ts <checkout> [<app folder in it>] [--token-file <file>]`: installs the checkout's dependencies as its
// lockfile pins them, install scripts off. The file holds a token that may read packages from GitHub Packages; it is deleted
// before anything of the repo runs. The token is in no environment and no argument: the repo's settings and any program its
// package manager starts could read it there. For a sandbox run, between `standards check --repo-code skip` and `only`. It
// refuses to start beside a token in its own environment, and ends with 1 when the install failed, saying why.
import '../core/env/started-in.ts'
import { readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { tokenVars, which } from '../core/env/index.ts'
import { installLocked } from '../core/install/index.ts'
import { execOnly } from '../core/shell/index.ts'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'token-file': { type: 'string' } } })
const [checkout, folder = '.'] = positionals
if (!checkout || positionals.length > 2) {
  console.error('usage: install.ts <checkout> [<app folder in it>] [--token-file <file>]')
  process.exit(2)
}
const file = values['token-file']
const token = file ? (await readFile(file, 'utf8')).trim() : undefined
if (file) await rm(file)
const held = tokenVars()
if (held.length) {
  console.error(`the repo's own programs could read ${held.join(', ')}: start the install without`)
  process.exit(1)
}
const root = resolve(checkout)
const app = resolve(root, folder)
if (app !== root && !app.startsWith(`${root}/`)) {
  console.error(`${folder} is no folder of ${checkout}`)
  process.exit(2)
}
const { ok, note } = await installLocked(root, app, { token, exec: execOnly, which: program => which(program) })
console.error(note)
process.exit(ok ? 0 : 1)
