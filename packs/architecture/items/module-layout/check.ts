import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { importGraph, isGenerated, isSource } from 'just-standards/sdk/modules'

/** More source files than this in one folder (its own, not its subfolders') is a flat bag, not a module. */
export const MAX_FILES = 12
const SHOWN = 5

/** Folders holding more than `max` of these files of their own (not counting subfolders). */
function flatIn(files: string[], max: number) {
  const count = new Map<string, string[]>()
  for (const path of files) {
    const dir = path.split('/').slice(0, -1).join('/') || '.'
    count.set(dir, [...(count.get(dir) ?? []), path])
  }
  return [...count].filter(([, names]) => names.length > max).map(([dir, names]) => ({ dir, files: names }))
}

/** No folder of maintained source holds more than MAX_FILES files of its own; tests, fixtures, examples and generated code don't count. */
export default async function moduleLayout(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const own = co.files.filter(isSource)
  if (own.length === 0) return { state: 'na', evidence: `${co.where} has no source code to lay out` }
  // code the source imports is source, wherever it sits: a folder renamed fixtures/ or examples/ doesn't stop counting
  const imported = co.local
    ? (await importGraph(co, own)).map(edge => edge.to).filter(path => !isSource(path) && !isGenerated(path) && !/\.(test|spec|stories)\./.test(path))
    : []
  const sources = [...new Set([...own, ...imported])]
  const flat = flatIn(sources, MAX_FILES).sort((a, b) => b.files.length - a.files.length)
  const folders = new Set(sources.map(path => path.split('/').slice(0, -1).join('/') || '.')).size
  if (flat.length === 0) return { state: 'pass', evidence: `${sources.length} source files in ${folders} folders, none with more than ${MAX_FILES} of its own` }
  const listed = flat.slice(0, SHOWN).map(({ dir, files }) => `${dir === '.' ? 'the root' : `${dir}/`} (${files.length} files)`)
  const more = flat.length > SHOWN ? ` and ${flat.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `flat folders, over ${MAX_FILES} source files each: ${listed.join(', ')}${more}` }
}
