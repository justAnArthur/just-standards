import { Glob } from 'bun'
import { join } from 'node:path'
import type { Check, LoadedItem, Scope as DeclaredScope, Workspace } from '../workspace/index.ts'

/**
 * The rules a strict pack keeps, so a pass means a real solution (docs/rework, part 2.2):
 * - every item's tests hold a junk fixture: the cheapest hack known to pass a weak check, asserted to fail;
 * - an item that claims every page checks more than one;
 * - every recipe says who owns the fix and which shortcuts are forbidden;
 * - every `must` item has a `verify.md`: the rubric the reviewer judges a fix's diff by.
 * A pack opts in with `strict: true`; for the others the same findings are warnings.
 */

/** The headings a strict pack's recipes need besides `REQUIRED_SECTIONS`. */
export const STRICT_SECTIONS = ['## Owning layer', '## Forbidden shortcuts']

/** The sections of `verify.md`, the rubric a reviewer applies to a fix's diff. */
export const VERIFY_SECTIONS = ['## Accept only if', '## Reject if']

/** A test named `junk: …` (`test`, `it`, or a `describe` block of them). */
const JUNK_TEST = /\b(?:test|it|describe)(?:\.\w+)?\(\s*(['"`])junk:/

export type Scope = DeclaredScope | 'script'

/**
 * What a check reads, from its declaration: `home` for the home page only, `pages` for a fixed list of paths, `crawl`
 * for the crawl sample. A `script` check reads whatever its code reads: its scope is declared, not derived.
 */
export function scopeOf(check: Check): Scope {
  switch (check.kind) {
    case 'crawl':
      return 'crawl'
    case 'http': {
      const paths = new Set(check.requests.map(request => request.path.replace(/\/$/, '') || '/'))
      return paths.size === 1 && paths.has('/') ? 'home' : 'pages'
    }
    case 'browser':
      return check.sample > 0 ? 'crawl' : check.pages.length === 1 && check.pages[0] === '/' ? 'home' : 'pages'
    case 'ai':
      return check.pages.length === 1 && check.pages[0] === '/' ? 'home' : 'pages'
    case 'psi':
      return check.path === '/' ? 'home' : 'pages'
    case 'repo':
      return 'repo'
    case 'github':
      return 'github'
    case 'dns':
      return 'dns'
    case 'script':
      return 'script'
  }
}

/** Words in `why` that claim more than one page. */
const EVERY_PAGE = /\b(every|each|all|any) (page|response|url|route)s?\b|\bsite-?wide\b|\bacross the site\b/i

/** Every page the claim is about can't be checked on the home page, or on a fixed handful of paths. */
const NARROW = new Set<Scope>(['home', 'pages'])

/** A recipe's "Done when" section: what it promises. */
const doneWhen = (recipe: string) => recipe.split(/^## Done when\s*$/m)[1]?.split(/^## /m)[0] ?? ''

async function hasJunkTest(item: LoadedItem) {
  for await (const file of new Glob('*.test.{ts,tsx}').scan({ cwd: item.dir, absolute: true })) {
    if (JUNK_TEST.test(await Bun.file(file).text())) return true
  }
  return false
}

export interface Finding {
  item: string
  problem: string
  /** an error in a strict pack, a warning elsewhere */
  strict: boolean
}

/** What keeps each item from the strict rules; `strict` says whether its pack holds to them. */
export async function strictProblems(ws: Workspace): Promise<Finding[]> {
  const findings: Finding[] = []
  for (const pack of ws.packs.values()) {
    const strict = pack.strict
    for (const item of pack.entries) {
      const add = (problem: string) => findings.push({ item: item.key, problem, strict })
      if (!(await hasJunkTest(item))) add('no junk fixture: a `junk: …` test in the item folder that runs the cheapest known hack and expects a fail')
      const recipe = Bun.file(join(item.dir, 'recipe.md'))
      const text = (await recipe.exists()) ? await recipe.text() : undefined
      // A script reads what its code reads: its declared scope is the claim.
      const derived = scopeOf(item.check)
      const scope = derived === 'script' ? (item.scope ?? 'script') : derived
      const claim = [item.why, doneWhen(text ?? '')].find(words => EVERY_PAGE.test(words))
      if (claim && NARROW.has(scope)) {
        const where = claim === item.why ? 'its why' : 'its recipe'
        add(
          `${where} claims every page ("${claim.match(EVERY_PAGE)?.[0]}"), but its check reads ${scope === 'home' ? 'the home page only' : 'a fixed list of paths'}`,
        )
      }
      // a must item's fix is judged by a reviewer against its rubric (docs/rework, part 2.3)
      if (item.severity === 'must') {
        const verify = Bun.file(join(item.dir, 'verify.md'))
        const rubric = (await verify.exists()) ? await verify.text() : ''
        const missing = VERIFY_SECTIONS.filter(heading => !rubric.split('\n').some(line => line.trim() === heading))
        if (missing.length) add(`a must item needs verify.md with ${missing.map(heading => `"${heading}"`).join(' and ')}: the reviewer's rubric`)
      }
      if (text !== undefined) {
        const lines = text.split('\n').map(line => line.trim())
        const missing = STRICT_SECTIONS.filter(heading => !lines.includes(heading))
        if (missing.length) add(`recipe.md has no ${missing.map(heading => `"${heading}"`).join(' or ')}`)
      }
    }
  }
  return findings
}

/**
 * Rules every pack keeps, strict or not: what an item declares agrees with its check, and items build on each other
 * without cycles.
 * - a `presence` item is never `must`: that a tag exists proves too little for a must;
 * - a declared `scope` is what the check reads (a script's is taken as declared);
 * - `requires` has no cycle, and an outcome or vertical item doesn't require an implementation item, nor the other
 *   way: a site's outcome is checked on its URL, a repo's build in the repo (`implies` may cross).
 */
export function taxonomyProblems(ws: Workspace): string[] {
  const problems: string[] = []
  const items = new Map([...ws.packs.values()].flatMap(pack => pack.entries.map(item => [item.key, item] as const)))
  const kindOf = (key: string) => ws.packs.get(key.split('/')[0] as string)?.kind
  for (const item of items.values()) {
    if (item.strength === 'presence' && item.severity === 'must') problems.push(`${item.key}: a presence item can't be must`)
    const derived = scopeOf(item.check)
    // `sitemap` and `external` are claims a crawl or a service meets: a crawl check may say sitemap, any check external.
    const fits = (declared: Scope) => declared === derived || (declared === 'sitemap' && derived === 'crawl') || declared === 'external'
    if (item.scope && derived !== 'script' && !fits(item.scope)) problems.push(`${item.key}: scope is ${item.scope}, but its check reads ${derived}`)
    const kind = kindOf(item.key)
    for (const key of item.requires) {
      const other = kindOf(key)
      if (kind && other && (kind === 'implementation') !== (other === 'implementation')) {
        problems.push(`${item.key}: requires ${key}, across an ${kind} and an ${other} pack (use implies)`)
      }
    }
  }
  // cycles, by depth-first search over requires
  const state = new Map<string, 'open' | 'done'>()
  const visit = (key: string, path: string[]) => {
    if (state.get(key) === 'done') return
    if (state.get(key) === 'open') {
      problems.push(`requires has a cycle: ${[...path.slice(path.indexOf(key)), key].join(' → ')}`)
      return
    }
    state.set(key, 'open')
    for (const next of items.get(key)?.requires ?? []) visit(next, [...path, key])
    state.set(key, 'done')
  }
  for (const key of items.keys()) visit(key, [])
  return problems
}

/**
 * Waivers saved under the key of an item merged into another: they no longer waive anything (the merged item checks
 * more than the waived one did), so the cell is checked. One line per waiver, naming the item to waive instead.
 */
export function droppedWaivers(ws: Workspace): string[] {
  const mergedInto = new Map([...ws.packs.values()].flatMap(pack => pack.entries.flatMap(item => item.merged.map(key => [key, item.key] as const))))
  return ws.businesses.flatMap(business =>
    business.waivers.flatMap(waiver => {
      const into = mergedInto.get(waiver.item)
      return into
        ? [`${business.id}: the waiver of ${waiver.item} is dropped: it was merged into ${into}, which is checked; waive ${into} if that is meant`]
        : []
    }),
  )
}

/**
 * Businesses that adopt a pack some items moved out of, or one that is gone: they still get those items, through the
 * aliases, but should adopt the packs the items live in now. One line per business, saying what to add and drop.
 */
export function adoptionWarnings(ws: Workspace): string[] {
  return ws.businesses.flatMap(business => {
    const adopted = new Set(business.packs.map(ref => ref.split('@')[0] as string))
    const add = new Set<string>()
    const drop = [...adopted].filter(id => !ws.packs.has(id))
    for (const id of adopted)
      for (const key of ws.packAliases.get(id) ?? []) if (!adopted.has(key.split('/')[0] as string)) add.add(key.split('/')[0] as string)
    if (add.size + drop.length === 0) return []
    const parts = [add.size ? `adopt ${[...add].sort().join(', ')}` : '', drop.length ? `drop ${drop.sort().join(', ')}` : ''].filter(Boolean)
    return [`${business.id} adopts packs whose items moved: ${parts.join('; ')} (old keys keep working meanwhile)`]
  })
}
