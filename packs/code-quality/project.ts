// For the build items' tests: a tiny TypeScript project, committed, that lints and typechecks with this repo's own
// eslint and tsc (put on PATH), offline: npm with an empty lockfile installs nothing.

import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { env } from 'just-standards/sdk'
import { withTools } from 'just-standards/sdk/testing/repo'

/** This repo's node_modules/.bin: the nearest one up from here that has tsc. */
const bin = (() => {
  for (let at = import.meta.dir; at !== dirname(at); at = dirname(at))
    if (existsSync(join(at, 'node_modules', '.bin', 'tsc'))) return join(at, 'node_modules', '.bin')
})()
if (bin && !env().PATH.split(':').includes(bin)) Object.assign(process.env, { PATH: `${bin}:${env().PATH}` })

/** `test` for a test that runs eslint and tsc: skipped locally without them, failed on CI. */
export const toolTest = withTools('eslint', 'tsc')

const ESLINT_JS = Bun.resolveSync('@eslint/js', import.meta.dir)
const TS_ESLINT = Bun.resolveSync('typescript-eslint', import.meta.dir)

/** A flat config on the recommended presets, then `rules`; `extra` is more config objects as source. */
export const eslintConfig = (rules: Record<string, unknown> = {}, extra = '') => `import js from '${ESLINT_JS}'
import tseslint from '${TS_ESLINT}'
export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { rules: ${JSON.stringify({ '@typescript-eslint/no-explicit-any': 'error', 'no-empty': ['error', { allowEmptyCatch: false }], ...rules })} },
  ${extra}
]
`
/** A config that parses TypeScript and turns no rule on. */
export const rulesOff = `import tseslint from '${TS_ESLINT}'
export default [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }]
`

export const tsconfig = (fields: Record<string, unknown> = {}, options: Record<string, unknown> = {}) =>
  JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', types: [], ...options },
    include: ['src'],
    ...fields,
  })

const dirs: string[] = []
export const cleanUp = () => Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))

export const git = (dir: string, ...args: string[]) =>
  Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir })
    .stdout.toString()
    .trim()

/**
 * The project, committed: scripts that pass whatever the code is (`"lint": "true"`), so a pass can only come from
 * the linter and tsc the check runs itself.
 */
export async function project(files: Record<string, string | null>) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-tsproject-'))
  dirs.push(dir)
  const all: Record<string, string | null> = {
    'package.json': JSON.stringify({ name: 'tiny', private: true, type: 'module', scripts: { lint: 'true', typecheck: 'true', build: 'true' } }),
    'package-lock.json': JSON.stringify({ name: 'tiny', lockfileVersion: 3, requires: true, packages: { '': { name: 'tiny' } } }),
    'tsconfig.json': tsconfig(),
    'eslint.config.mjs': eslintConfig(),
    'src/index.ts': 'export const n: number = 1\n',
    ...files,
  }
  for (const [path, text] of Object.entries(all)) if (text !== null) await Bun.write(join(dir, path), text)
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'tiny')
  return dir
}
