// The first errors in a tool's output, for evidence.

import { plain } from 'just-standards/sdk/exec'

const SHOWN = 5

/**
 * The first errors in a tool's output, as `file:line message`: tsc (`a.ts(3,5): error TS2322: …` or the pretty form),
 * ESLint's stylish format, Biome's diagnostics; else the lines that say error, else the last lines.
 */
export function firstErrors(output: string, root: string, max = SHOWN): string[] {
  const lines = plain(output)
    .split('\n')
    .map(line => line.replaceAll(`${root}/`, '').replace(/\s+$/, ''))
  const found: string[] = []
  let file: string | undefined
  for (const [i, line] of lines.entries()) {
    const tsc = line.match(/^(\S.*?)(?:\((\d+),\d+\)|:(\d+):\d+)\s*-?:?\s*error (TS\d+): (.*)$/)
    if (tsc) {
      found.push(`${tsc[1]}:${tsc[2] ?? tsc[3]} ${tsc[4]} ${tsc[5]}`)
      continue
    }
    if (/^[^\s].*\.\w+$/.test(line) && !line.includes(' ')) file = line
    const eslint = line.match(/^\s+(\d+):\d+\s+error\s+(.+?)(?:\s{2,}(\S+))?$/)
    if (eslint && file) {
      found.push(`${file}:${eslint[1]} ${eslint[2]}${eslint[3] ? ` (${eslint[3]})` : ''}`)
      continue
    }
    const biome = line.match(/^(\S+?):(\d+):\d+\s+(\S+)/)
    if (biome && /━/.test(line)) {
      const message = lines
        .slice(i + 1, i + 4)
        .find(next => /^\s*[✖×!]/.test(next))
        ?.replace(/^\s*[✖×!]\s*/, '')
      found.push(`${biome[1]}:${biome[2]} ${biome[3]}${message ? ` ${message}` : ''}`)
    }
  }
  if (found.length) return found.slice(0, max)
  const said = lines.filter(line => /\berror\b/i.test(line) && line.trim())
  return (said.length ? said : lines.filter(line => line.trim()).slice(-max)).slice(0, max).map(line => line.trim())
}
