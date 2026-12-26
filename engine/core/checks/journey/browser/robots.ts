// robots.txt as RFC 9309 reads it, for the pages a journey's browser opens.
import { checker } from '../../expect.ts'

export interface Rule {
  allow: boolean
  pattern: string
}

/** Percent escapes spelled one way, so a rule and an address that mean the same bytes compare equal. */
const spelled = (text: string) =>
  text.replace(/[^\x21-\x7e]+/g, encodeURIComponent).replace(/%([0-9a-f]{2})/gi, (_, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16))
    return /[A-Za-z0-9._~-]/.test(char) ? char : `%${hex.toUpperCase()}`
  })

/** The rules of each group, by the agents it names. */
function groupsOf(robots: string) {
  const groups: { agents: string[]; rules: Rule[] }[] = []
  let naming = false
  for (const line of robots.split(/\r\n|\r|\n/)) {
    // the site's own text: cut, not matched, so no line of it takes longer than its length
    const said = line.split('#', 1)[0]!
    const colon = said.indexOf(':')
    if (colon < 0) continue
    const name = said.slice(0, colon).trim().toLowerCase()
    const value = said.slice(colon + 1).trim()
    if (name === 'user-agent') {
      if (!naming) groups.push({ agents: [], rules: [] })
      groups.at(-1)!.agents.push(value.toLowerCase())
      naming = true
    } else if (name === 'allow' || name === 'disallow') {
      naming = false
      // a rule before any group belongs to none, and an empty one says nothing
      if (value) groups.at(-1)?.rules.push({ allow: name === 'allow', pattern: spelled(value) })
    }
  }
  return groups
}

/** Whether `pattern` matches the start of `path`: `*` stands for anything, a last `$` for the end. */
function matches(pattern: string, path: string) {
  const anchored = pattern.endsWith('$')
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*')
  if (!path.startsWith(parts[0]!)) return false
  let at = parts[0]!.length
  for (const [i, part] of parts.entries()) {
    if (i === 0) continue
    // the last part of an anchored pattern stands at the very end
    const found =
      anchored && i === parts.length - 1 ? (path.endsWith(part) && path.length - part.length >= at ? path.length - part.length : -1) : path.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return !anchored || parts.length > 1 || at === path.length
}

/** The rules of robots.txt for the checker: its own group's, else those of `*`. */
export function rulesOf(robots: string): Rule[] {
  const product = checker().split(/[/\s]/)[0]!.toLowerCase()
  const groups = groupsOf(robots)
  const own = groups.filter(group => group.agents.includes(product))
  return (own.length ? own : groups.filter(group => group.agents.includes('*'))).flatMap(group => group.rules)
}

/** Whether `rules` let the checker open `url`: the longest one that matches, Allow on a tie. */
export function mayOpen(rules: Rule[], url: URL): boolean {
  if (url.pathname === '/robots.txt') return true
  const path = spelled(`${url.pathname}${url.search}`)
  const [best] = rules.filter(rule => matches(rule.pattern, path)).sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow))
  return best?.allow ?? true
}
