// robots.txt as RFC 9309 reads it: groups of user agents with their rules, and the sitemaps it names.

export interface Rule {
  allow: boolean
  path: string
}

export interface Group {
  /** product tokens, lower case: `*`, `googlebot` */
  agents: string[]
  rules: Rule[]
}

export interface Robots {
  groups: Group[]
  /** every `Sitemap:` line, as written */
  sitemaps: string[]
}

/** The groups and sitemaps of a robots.txt. Consecutive `User-agent` lines share one group; comments and unknown lines are skipped. */
export function parseRobots(text: string): Robots {
  const groups: Group[] = []
  const sitemaps: string[] = []
  let open: Group | undefined
  let inRules = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const field = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (field === 'sitemap') {
      if (value) sitemaps.push(value)
    } else if (field === 'user-agent') {
      if (!open || inRules) {
        open = { agents: [], rules: [] }
        groups.push(open)
        inRules = false
      }
      open.agents.push(value.toLowerCase())
    } else if ((field === 'allow' || field === 'disallow') && open) {
      inRules = true
      // an empty Disallow allows everything: no rule
      if (value) open.rules.push({ allow: field === 'allow', path: value })
    }
  }
  return { groups, sitemaps }
}

/** The rules a crawler obeys: every group naming its token, else every `*` group (RFC 9309, 2.2.1). */
export function rulesFor(robots: Robots, token: string): Rule[] {
  const named = robots.groups.filter(group => group.agents.includes(token.toLowerCase()))
  const groups = named.length ? named : robots.groups.filter(group => group.agents.includes('*'))
  return groups.flatMap(group => group.rules)
}

const patterns = new Map<string, RegExp>()
/** A rule's path as a regex from the start of the path: `*` any run of characters, a final `$` the end. */
function patternOf(path: string) {
  let pattern = patterns.get(path)
  if (!pattern) {
    const anchored = path.endsWith('$')
    const body = (anchored ? path.slice(0, -1) : path)
      .split('*')
      .map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')
    pattern = new RegExp(`^${body}${anchored ? '$' : ''}`)
    patterns.set(path, pattern)
  }
  return pattern
}

/** The rule that decides `path` (with its query): the longest match, Allow winning a tie; undefined when none matches. */
export function ruleFor(rules: Rule[], path: string): Rule | undefined {
  let best: Rule | undefined
  for (const rule of rules) {
    if (!patternOf(rule.path).test(path)) continue
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow && !best.allow)) best = rule
  }
  return best
}

/** Whether the rules let a crawler fetch `path`. */
export const allowed = (rules: Rule[], path: string) => ruleFor(rules, path)?.allow ?? true

/**
 * The search crawlers a site is read by, Google's and Bing's, each under the group it obeys (its own, else `*`). The `*`
 * group alone is no crawler: a site that shuts it and opens named search crawlers (an allowlist) is open to search.
 */
export const SEARCH_CRAWLERS = ['googlebot', 'bingbot']
