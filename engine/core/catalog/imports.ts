import { Glob } from 'bun'
import { dirname, relative, resolve, sep } from 'node:path'
import type { Workspace } from '../workspace/index.ts'

const IMPORT = /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

/**
 * Every import in a pack's code that reaches outside the pack's own folder, as `pack: file imports spec`. A pack is
 * self-contained so it can live in any repo: it imports `just-standards/sdk`, packages, and its own files, nothing else.
 */
export async function importProblems(ws: Workspace) {
  const problems: string[] = []
  for (const pack of ws.packs.values()) {
    for await (const file of new Glob('**/*.{ts,tsx,mts,js,mjs}').scan({ cwd: pack.dir, absolute: true })) {
      if (file.includes(`${sep}node_modules${sep}`)) continue
      const text = await Bun.file(file).text()
      for (const match of text.matchAll(IMPORT)) {
        const spec = (match[1] ?? match[2]) as string
        if (spec.startsWith('.') && relative(pack.dir, resolve(dirname(file), spec)).startsWith('..')) {
          problems.push(`${pack.id}: ${relative(pack.dir, file)} imports ${spec}, outside the pack: use just-standards/sdk`)
        }
        if (spec.startsWith('/')) problems.push(`${pack.id}: ${relative(pack.dir, file)} imports the absolute path ${spec}`)
      }
    }
  }
  return problems
}
