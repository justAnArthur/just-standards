import { Glob } from 'bun'
import { realpath } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { BUNDLED_PACKS, type LoadedItem, type LoadedPack, type Workspace } from '../workspace/index.ts'
import { citedBy, lockOf } from './sources.ts'
import type { Finding } from './strict.ts'

/**
 * The model every pack follows (packs/README.md, "The model"): an area per pack, a basis per item, jurisdictions for the
 * law, where and how often an item runs, typed changes, and the fixtures a verified pack's items need. Each finding is
 * an error (`strict`) or a warning.
 */

/** Changelog entries dated from this day on say what kind of change they are; older ones were written before the field. */
export const TYPED_CHANGES_SINCE = '2026-12-12'

/** An import of the AI judge from the SDK: `ai` in the braces of an import from `just-standards/sdk`. */
const AI_IMPORT = /import\s*\{[^}]*\bai\b[^}]*\}\s*from\s*['"]just-standards\/sdk['"]/
const LOCAL_IMPORT = /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g

/** A test named `junk: …`, as the strict rules read it. */
const JUNK_TEST = /\b(?:test|it|describe)(?:\.\w+)?\(\s*(['"`])junk:/
/** A test that expects a state, by its quoted name: `toBe('pass')`, `state: 'na'`. */
const expects = (state: string) => new RegExp(`['"\`]${state}['"\`]`)
/** A script that returns a state itself: `state: 'na'`. */
const returns = (state: string) => new RegExp(`\\bstate:\\s*['"\`]${state}['"\`]`)

const isBundled = async (dir: string) => {
  const [packs, own] = await Promise.all([realpath(BUNDLED_PACKS).catch(() => BUNDLED_PACKS), realpath(dir).catch(() => dir)])
  return own.startsWith(packs + sep)
}

/** The item's script and the pack's own modules it imports, as text: what a static scan of its code reads. */
async function codeOf(item: LoadedItem, packDir: string) {
  const file = item.check.kind === 'script' ? item.check.file : item.check.kind === 'browser' ? item.check.script : undefined
  if (!file) return ''
  const texts: string[] = []
  const seen = new Set<string>()
  const read = async (path: string) => {
    if (seen.has(path) || relative(packDir, path).startsWith('..')) return
    seen.add(path)
    const source = Bun.file(path)
    if (!(await source.exists())) return
    const text = await source.text()
    texts.push(text)
    for (const match of text.matchAll(LOCAL_IMPORT)) await read(resolve(dirname(path), match[1] as string))
  }
  await read(join(item.dir, file))
  return texts.join('\n')
}

async function testsOf(dir: string) {
  const texts: string[] = []
  for await (const file of new Glob('*.test.{ts,tsx}').scan({ cwd: dir, absolute: true })) texts.push(await Bun.file(file).text())
  return texts.join('\n')
}

async function packProblems(pack: LoadedPack, add: (item: string, problem: string, strict?: boolean) => void) {
  if (!pack.area) add(pack.id, 'pack.yml has no area: one of lawful, found, fast, safe, usable, trustworthy, converts, built-well')
  if (pack.verified && !(await isBundled(pack.dir))) add(pack.id, 'verified: true is only for the packs of just-standards itself')
  if (pack.verified && !pack.strict) add(pack.id, 'a verified pack is strict: true')
  for (const entry of pack.changelog) {
    if (!entry.change && entry.date >= TYPED_CHANGES_SINCE) {
      add(pack.id, `changelog ${entry.version} has no change: added, tightened, loosened, fixed-false-positive, severity, moved, editorial or removed`)
    }
  }
}

async function itemProblems(item: LoadedItem, pack: LoadedPack, lock: Record<string, unknown>, add: (problem: string, strict?: boolean) => void) {
  const { basis } = item
  if (!basis)
    add(
      item.sources?.length
        ? 'no basis: sources alone, the field before the v1 model, is an error now; move them into basis.sources, each with its type'
        : 'no basis: give its sources, or a practice and why',
    )
  if (basis?.kind === 'practice') {
    if (basis.why.trim().split(/\s+/).length < 5) add('a practice needs a why of a sentence at least')
    if (pack.area === 'lawful') add('a Lawful item rests on the law: its basis is sources, never a practice')
    else if (item.severity === 'must' && pack.area !== 'built-well') add('a practice is never must, except in Built well: cite a source, or make it should')
  }
  if (basis?.kind === 'source' && basis.practice && basis.practice.why.trim().split(/\s+/).length < 5)
    add("a source basis's practice needs a why of a sentence at least")
  if (pack.area === 'lawful') {
    if (basis?.kind === 'source' && !basis.sources.some(source => source.type === 'law' || source.type === 'regulator')) {
      add('a Lawful item cites at least one law or regulator')
    }
    if (!item.jurisdictions) add('a Lawful item names its jurisdictions')
  }
  for (const source of basis ? citedBy(item) : []) {
    if (!(source.url in lock)) add(`cites a source its pack's sources.lock.json lacks: ${source.url} (standards sources --add --pack ${pack.id})`)
  }
  if (item.applies_when?.dependency) add('applies_when.dependency is deprecated (a warning, still read): name the framework in stacks', false)

  for (const field of ['runs_on', 'cost', 'interval'] as const) if (!item[field]) add(`no ${field}`)
  const kind = item.check.kind
  if (item.runs_on === 'source' && !item.level) add('an item that reads the repo has a level: repo or app')
  if (item.level && item.runs_on !== 'source') add('level is only for items that read the repo (runs_on: source)')
  if (item.runs_on === 'anonymous' && kind === 'psi') add('a psi check never runs on an anonymous scan: its quota is for saved sites')
  if (item.runs_on === 'anonymous' && item.intrusive) add('an intrusive item never runs on an anonymous scan: only a site that allows it')
  if (item.runs_on === 'anonymous' && ['repo', 'github'].includes(kind)) add(`a ${kind} check reads the repo: runs_on is source`)
  const code = await codeOf(item, pack.dir)
  if (item.cost !== 'model' && (kind === 'ai' || AI_IMPORT.test(code))) add('it asks the AI judge: cost is model')
}

/** Fixtures a verified item needs (an error there, a warning elsewhere): met, junk, its manual paths, and na where its script returns it. */
async function fixtureProblems(item: LoadedItem, pack: LoadedPack, add: (problem: string, strict?: boolean) => void) {
  const tests = await testsOf(item.dir)
  const code = await codeOf(item, pack.dir)
  const missing: string[] = []
  if (!expects('pass').test(tests)) missing.push('met (a test that expects pass)')
  if (!JUNK_TEST.test(tests)) missing.push('junk (a `junk: …` test)')
  if ((item.manual || returns('manual').test(code)) && !expects('manual').test(tests)) missing.push('its manual paths')
  if (returns('na').test(code) && !expects('na').test(tests)) missing.push('na (its script returns it)')
  if (missing.length) add(`fixtures missing: ${missing.join(', ')}`, pack.verified)
}

/** Every pack and item held to the model; `strict: false` findings are warnings. */
export async function modelProblems(ws: Workspace): Promise<Finding[]> {
  const findings: Finding[] = []
  for (const pack of ws.packs.values()) {
    await packProblems(pack, (item, problem, strict = true) => findings.push({ item, problem, strict }))
    const lock = await lockOf(pack.dir)
    for (const item of pack.entries) {
      const add = (problem: string, strict = true) => findings.push({ item: item.key, problem, strict })
      await itemProblems(item, pack, lock, add)
      await fixtureProblems(item, pack, add)
    }
  }
  return findings
}
