import type { Context, Outcome } from 'just-standards/sdk'
import { dirname, join, normalize } from 'node:path'
import { checkout, isOutcome, trackedAbove } from 'just-standards/sdk/checkout'
import { isSource } from 'just-standards/sdk/modules'

/** A glossary needs at least this many terms to name a domain. */
export const MIN_TERMS = 5
/** And at least this share of them must appear in the code, or it describes another codebase. */
export const MIN_USED = 0.6

/** `**Term**:` at the start of a line, as GLOSSARY-FORMAT.md writes a definition. */
const TERM = /^\*\*([^*\n]{2,60})\*\*\s*:/gm

/** Code as words: identifiers split at camelCase, PascalCase, kebab-case and snake_case, lowercased, space-separated. */
export const wordsOf = (code: string) =>
  ` ${code
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')} `

/** Whether the term's words appear in that order as whole words; the last may be plural or singular (`Packs` for `Pack`). */
export const uses = (words: string, term: string) => {
  const parts = term
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  if (parts.length === 0) return false
  const last = parts.pop() as string
  const stem = last.replace(/(es|s)$/, '')
  return new RegExp(` ${[...parts, `(?:${stem}|${last})(?:e?s)?`].join(' ')} `).test(words)
}

/**
 * A root GLOSSARY.md (or the GLOSSARY.md files a GLOSSARY-MAP.md points to) defines the domain's terms, and the code uses
 * most of them. A monorepo app's glossary may sit at the repo's root, above the app's folder: the nearest tracked one counts.
 */
export default async function domainGlossary(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const up = await trackedAbove(co, ['GLOSSARY-MAP.md', 'GLOSSARY.md'])
  // the nearest wins: the app's own files, else the first above it (a map before a glossary in the same folder)
  const nearestUp = up[0]
  const mapPath = co.files.includes('GLOSSARY-MAP.md')
    ? 'GLOSSARY-MAP.md'
    : co.files.includes('GLOSSARY.md')
      ? undefined
      : nearestUp?.endsWith('GLOSSARY-MAP.md')
        ? nearestUp
        : undefined
  const map = mapPath ? ((await co.read(mapPath)) ?? '') : undefined
  // a map's links are relative to the map's own folder; a glossary above the app counts when git tracks it
  const linked = (path: string) => normalize(join(dirname(mapPath ?? '.'), path))
  const exists = async (path: string) =>
    co.files.includes(path) || (path.startsWith('../') && (await trackedAbove(co, [path.replace(/^(\.\.\/)+/, '')])).includes(path))
  const links = map === undefined ? [] : [...map.matchAll(/\]\((?:\.\/)?([^)\s]*GLOSSARY\.md)\)/g)].map(match => linked(match[1] as string))
  const found = await Promise.all(links.map(exists))
  const glossaries =
    map !== undefined ? links.filter((_, index) => found[index]) : co.files.includes('GLOSSARY.md') ? ['GLOSSARY.md'] : nearestUp ? [nearestUp] : []
  if (glossaries.length === 0)
    return {
      state: 'fail',
      evidence: map !== undefined ? `${mapPath} links no GLOSSARY.md that exists` : 'no GLOSSARY.md at the root (nor above the app, up to the repo root)',
    }

  const terms = new Set<string>()
  for (const path of glossaries) for (const match of ((await co.read(path)) ?? '').matchAll(TERM)) terms.add((match[1] as string).trim())
  if (terms.size < MIN_TERMS) {
    return { state: 'fail', evidence: `${glossaries.join(', ')} defines ${terms.size} terms as \`**Term**:\`; a domain needs at least ${MIN_TERMS}` }
  }

  const words = wordsOf((await Promise.all(co.files.filter(isSource).map(path => co.read(path)))).join('\n'))
  const unused = [...terms].filter(term => !uses(words, term))
  const used = terms.size - unused.length
  if (used / terms.size < MIN_USED) {
    return {
      state: 'fail',
      evidence: `only ${used} of ${terms.size} glossary terms appear in the code; missing: ${unused.slice(0, 8).join(', ')}${unused.length > 8 ? ', …' : ''}`,
    }
  }
  return {
    state: 'pass',
    evidence: `${glossaries.join(', ')}: ${terms.size} terms, ${used} used in the code${unused.length ? ` (not yet: ${unused.slice(0, 5).join(', ')})` : ''}`,
  }
}
