import { type Context, crawl, get, type Outcome, pathOf, sameForUa } from 'just-standards/sdk'

/**
 * The AI crawlers a site lets in, with the user agent each sends: the ones that index for answers and the ones that fetch
 * a page a user asked about. Google-Extended and Applebot-Extended are robots.txt tokens only: Google and Apple fetch
 * as Googlebot and Applebot.
 */
export const BOTS: { token: string; ua?: string }[] = [
  { token: 'GPTBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' },
  { token: 'OAI-SearchBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot' },
  { token: 'ChatGPT-User', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot' },
  { token: 'ClaudeBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' },
  { token: 'Claude-SearchBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)' },
  { token: 'Claude-User', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +https://www.anthropic.com)' },
  { token: 'PerplexityBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)' },
  {
    token: 'Perplexity-User',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
  },
  { token: 'Google-Extended' },
  { token: 'Applebot-Extended' },
]

/** Pages of the crawl checked besides the home page: robots rules per path, and the same page for every crawler. */
const PAGES = 5

interface Rule {
  allow: boolean
  path: string
}
interface Group {
  agents: string[]
  rules: Rule[]
}

/** robots.txt as RFC 9309 reads it: consecutive user-agent lines open a group, its allow and disallow lines follow. */
export function parseRobots(text: string): Group[] {
  const groups: Group[] = []
  let current: Group | undefined
  let lastWasAgent = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const match = line.match(/^([a-z-]+)\s*:\s*(.*)$/i)
    if (!match) continue
    const key = (match[1] as string).toLowerCase()
    const value = (match[2] as string).trim()
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current || (key !== 'allow' && key !== 'disallow')) continue
    // an empty Disallow allows everything: it is no rule at all
    if (value) current.rules.push({ allow: key === 'allow', path: value })
  }
  return groups
}

/** The rules for a crawler: every group naming its token (merged), or else every `*` group. */
export function rulesFor(groups: Group[], token: string) {
  const name = token.toLowerCase()
  // the product token, matched whole: a `Google` group is not Google-Extended's
  const own = groups.filter(group => group.agents.some(agent => agent.replace(/\/.*$/, '') === name))
  const chosen = own.length > 0 ? own : groups.filter(group => group.agents.includes('*'))
  return chosen.flatMap(group => group.rules)
}

const patternOf = (path: string) => {
  const anchored = path.endsWith('$')
  const body = (anchored ? path.slice(0, -1) : path).split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${body.join('.*')}${anchored ? '$' : ''}`)
}

/** Whether the rules let a crawler fetch `path`: the longest matching rule wins, and allow wins a tie (RFC 9309 §2.2.2). */
export function allowed(rules: Rule[], path: string) {
  let best: Rule | undefined
  for (const rule of rules) {
    if (!patternOf(rule.path).test(path)) continue
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule
  }
  return best?.allow ?? true
}

async function robotsTxt(url: string) {
  const robots = new URL('/robots.txt', url).href
  const response = await get(robots)
  const text = await response.text()
  return { robots, status: response.status, text: response.ok ? text : '' }
}

async function fetchAs(url: string, ua?: string) {
  try {
    const response = await get(url, ua ? { headers: { 'user-agent': ua } } : {})
    await response.body?.cancel()
    const challenged = response.headers.get('cf-mitigated') === 'challenge' || response.headers.has('x-vercel-mitigated')
    return { status: response.status, challenged }
  } catch (error) {
    return { status: 0, challenged: false, error: (error as Error).message }
  }
}

/**
 * robots.txt lets each AI crawler fetch the home page and a sample of the crawl, the site (or its CDN) answers 200 to
 * each one's user agent, and each gets the page a browser gets: no cloaking.
 */
export default async function aiCrawlers({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const path = new URL(asset.url).pathname
  let robots: Awaited<ReturnType<typeof robotsTxt>>
  try {
    robots = await robotsTxt(asset.url)
  } catch (error) {
    return { state: 'error', evidence: `robots.txt did not respond (${(error as Error).message})` }
  }
  // RFC 9309 §2.3.1.4: a robots.txt that errors means "disallow everything" to a careful crawler
  if (robots.status >= 500) return { state: 'fail', evidence: `${robots.robots} answered ${robots.status}: crawlers read that as disallow all` }

  const baseline = await fetchAs(asset.url)
  if (baseline.status !== 200)
    return { state: 'error', evidence: `${asset.url} answered ${baseline.status || `nothing (${baseline.error})`} to a plain request` }

  const groups = parseRobots(robots.text)
  const failures: string[] = []
  const pages = (await crawl(asset.url, PAGES)).filter(page => page.status === 200 && page.html)
  const paths = [...new Set([path, ...pages.map(page => new URL(page.final).pathname)])]
  for (const bot of BOTS) {
    const shut = paths.filter(each => !allowed(rulesFor(groups, bot.token), each))
    if (shut.length)
      failures.push(`robots.txt disallows ${shut.slice(0, 3).join(', ')}${shut.length > 3 ? ` and ${shut.length - 3} more` : ''} for ${bot.token}`)
  }
  const answers = await Promise.all(BOTS.filter(bot => bot.ua).map(async bot => ({ bot, ...(await fetchAs(asset.url as string, bot.ua)) })))
  for (const { bot, status, challenged } of answers) {
    if (status !== 200 || challenged) failures.push(`${asset.url} answers ${status || 'nothing'}${challenged ? ' with a challenge' : ''} to ${bot.token}`)
  }
  if (failures.length > 0) return { state: 'fail', evidence: failures.join('; ') }
  // what each crawler reads must be what a visitor reads
  const urls = [asset.url, ...pages.map(page => page.final).filter(url => pathOf(url) !== pathOf(asset.url as string))]
  for (const url of [...new Set(urls)]) {
    try {
      const difference = await sameForUa(['gptbot', 'oai-searchbot', 'claudebot', 'perplexitybot'], url)
      if (difference) return { state: 'fail', evidence: difference }
    } catch (error) {
      return { state: 'error', evidence: (error as Error).message }
    }
  }
  const source = robots.status === 200 ? robots.robots : `no robots.txt (${robots.status})`
  return {
    state: 'pass',
    evidence: `${source} allows ${BOTS.map(bot => bot.token).join(', ')} on ${paths.length} paths; the site answers 200 to each crawler's user agent with the page a browser gets`,
  }
}
