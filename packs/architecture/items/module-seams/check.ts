import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { deepImports, importGraph, isCode, modulesOf, siblingCycles } from 'just-standards/sdk/modules'

const SHOWN = 4

/**
 * Every import into a module (a folder with an index, mod or main file) goes through that entry, and no two sibling
 * folders import each other. Reads every code file, so it needs the asset's local checkout.
 */
export default async function moduleSeams(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  if (!co.local) return { state: 'error', evidence: 'module-seams reads every source file: give the asset a local `path`' }
  const code = co.files.filter(isCode)
  if (code.length === 0) return { state: 'pass', evidence: `${co.where} has no code` }
  const edges = await importGraph(co, code)
  const modules = modulesOf(co.files)
  const deep = deepImports(edges, modules)
  const cycles = siblingCycles(edges)
  if (deep.length === 0 && cycles.length === 0) {
    return {
      state: 'pass',
      evidence: `${edges.length} imports between ${code.length} files: ${modules.size} modules entered only through their entry, and no cycles between sibling folders`,
    }
  }
  const parts: string[] = []
  if (deep.length) {
    const shown = deep.slice(0, SHOWN).map(edge => `${edge.from} → ${edge.to} (behind ${edge.module}/'s entry)`)
    parts.push(`${deep.length} imports reach past a module's entry: ${shown.join('; ')}${deep.length > SHOWN ? '; …' : ''}`)
  }
  if (cycles.length) parts.push(`sibling folders import each other: ${cycles.map(group => group.join(' ↔ ')).join('; ')}`)
  return { state: 'fail', evidence: parts.join('. ') }
}
