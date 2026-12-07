import { Glob } from 'bun'
import { join } from 'node:path'
import type { Check, LoadedItem, Workspace } from '../workspace/index.ts'

/**
 * The rules a strict pack keeps, so a pass means a real solution (docs/rework, part 2.2):
 * - every item's tests hold a junk fixture: the cheapest hack known to pass a weak check, asserted to fail;
 * - an item that claims every page checks more than one;
 * - every recipe says who owns the fix and which shortcuts are forbidden.
 * A pack opts in with `strict: true`; for the others the same findings are warnings.
 */

/** The headings a strict pack's recipes need besides `REQUIRED_SECTIONS`. */
export const STRICT_SECTIONS = ['## Owning layer', '## Forbidden shortcuts']

/** A test named `junk: …` (`test`, `it`, or a `describe` block of them). */
const JUNK_TEST = /\b(?:test|it|describe)(?:\.\w+)?\(\s*(['"`])junk:/

export type Scope = 'home' | 'pages' | 'crawl' | 'sitemap' | 'repo' | 'github' | 'dns' | 'external' | 'script'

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
      const scope = scopeOf(item.check)
      const claim = [item.why, doneWhen(text ?? '')].find(words => EVERY_PAGE.test(words))
      if (claim && NARROW.has(scope)) {
        const where = claim === item.why ? 'its why' : 'its recipe'
        add(
          `${where} claims every page ("${claim.match(EVERY_PAGE)?.[0]}"), but its check reads ${scope === 'home' ? 'the home page only' : 'a fixed list of paths'}`,
        )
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
