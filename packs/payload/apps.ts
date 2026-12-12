/** An app's constants: `const PAGES = 'pages'` and `const PREVIEWED = ['pages', POSTS] as const`, by name. */
export interface Constants {
  strings: Map<string, string>
  arrays: Map<string, string>
}

/** The string and array constants of `texts` (one app's code): a config often names its slugs through them. */
export function constantsIn(texts: string[]): Constants {
  const strings = new Map<string, string>()
  const arrays = new Map<string, string>()
  for (const text of texts) {
    for (const m of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*(['"`])([^'"`$\n]+)\2/g)) strings.set(m[1]!, m[3]!)
    for (const m of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*\[([^\]]*)\]/g)) arrays.set(m[1]!, m[2]!)
  }
  return { strings, arrays }
}

/** The names in an array's body: literals, constants (`PAGES_SLUG`) and spread array constants (`...PREVIEWED`). */
function namesIn(body: string, constants: Constants, depth = 0): string[] {
  const names: string[] = []
  for (const m of body.matchAll(/(['"`])([^'"`]+)\1|(\.\.\.)?\s*([A-Za-z_$][\w$]*)/g)) {
    if (m[2]) names.push(m[2])
    else if (m[3]) {
      const array = constants.arrays.get(m[4]!)
      if (array !== undefined && depth < 3) names.push(...namesIn(array, constants, depth + 1))
    } else {
      const value = constants.strings.get(m[4]!)
      if (value) names.push(value)
    }
  }
  return names
}

/** The names a config lists under `key`: `key: ['a', B, ...C]` or `key: C`, constants resolved. */
export function listedUnder(block: string, key: string, constants: Constants): string[] {
  const literal = block.match(new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`))
  if (literal) return namesIn(literal[1]!, constants)
  const named = block.match(new RegExp(`\\b${key}\\s*:\\s*([A-Za-z_$][\\w$]*)\\b`))?.[1]
  const array = named ? constants.arrays.get(named) : undefined
  return array === undefined ? [] : namesIn(array, constants)
}
