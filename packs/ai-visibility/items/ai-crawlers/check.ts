import { type Context, crawl, get, type Outcome, pathOf, sameForUa, withChecker } from 'just-standards/sdk'
import { answerOf, bypassed, challenged, unreadReason } from 'just-standards/sdk/firewall'

/**
 * What a crawler is for. `search` indexes pages an AI search answers from and cites; `user` fetches a page a person asked
 * an assistant about. A site must let both in. `training` gathers text to train models: letting it in or not is the
 * owner's choice and never fails the item (OpenAI, Anthropic, Google and Apple each say blocking it leaves search alone).
 */
export type Role = 'search' | 'user' | 'training'

/**
 * The AI crawlers, with the user agent each sends. Google-Extended and Applebot-Extended are robots.txt tokens only:
 * Google and Apple fetch as Googlebot and Applebot.
 */
export const BOTS: { token: string; role: Role; ua?: string; /** whether its vendor says it obeys robots.txt */ robots?: false }[] = [
  {
    token: 'OAI-SearchBot',
    role: 'search',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  },
  // OpenAI: robots.txt rules may not apply to ChatGPT-User, and it isn't used to decide what appears in ChatGPT search
  {
    token: 'ChatGPT-User',
    role: 'user',
    robots: false,
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  },
  {
    token: 'Claude-SearchBot',
    role: 'search',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)',
  },
  { token: 'Claude-User', role: 'user', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +https://www.anthropic.com)' },
  {
    token: 'PerplexityBot',
    role: 'search',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  },
  {
    token: 'Perplexity-User',
    role: 'user',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
  },
  { token: 'GPTBot', role: 'training' },
  { token: 'ClaudeBot', role: 'training' },
  { token: 'Google-Extended', role: 'training' },
  { token: 'Applebot-Extended', role: 'training' },
]
const REQUIRED = BOTS.filter(bot => bot.role !== 'training')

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
    // each a request of its own: they are compared, and say whether the host refuses the checker now
    const response = await get(url, { ...(ua ? { headers: { 'user-agent': withChecker(ua) } } : {}), cache: 'no-store' })
    await response.body?.cancel()
    return { status: response.status, headers: response.headers, challenged: challenged(response) }
  } catch (error) {
    return { status: 0, headers: new Headers(), challenged: undefined, error: (error as Error).message }
  }
}

/**
 * robots.txt lets each AI search crawler and each assistant that fetches for a person read the home page and a sample of
 * the crawl: the policy the site declares to them. What each one's user agent gets from the checker's address is reported: a
 * refusal or a challenge, as a firewall gives an impersonator; every one refused is an error, since that can't be told
 * from a "block AI bots" switch. Another page than a browser gets (cloaking) fails. The training crawlers it shuts out
 * are reported. With the site's bypass secret set, its firewall lets every one of those requests through, so what it gives
 * the crawlers is a person's to check: never a pass.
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
  if (answerOf(robots.status) === 'unavailable')
    return { state: 'fail', evidence: `${robots.robots} answered ${robots.status}: crawlers read that as disallow all` }

  const baseline = await fetchAs(asset.url)
  if (baseline.status !== 200 || baseline.challenged)
    return {
      state: 'error',
      ...(baseline.status ? unreadReason(baseline) : {}),
      evidence: `${asset.url} answered ${baseline.status || `nothing (${baseline.error})`}${baseline.challenged ? ' with a challenge' : ''} to a plain request`,
    }

  const groups = parseRobots(robots.text)
  const failures: string[] = []
  const pages = (await crawl(asset.url, PAGES)).filter(page => page.status === 200 && page.html)
  // the pages the site wants found: the home page and the sitemap's (every page, without one); a linked account page
  // the sitemap leaves out and robots.txt shuts is private, not an AI block
  const wanted = pages.filter(page => page.via !== 'link' || page.listed !== false)
  const paths = [...new Set([path, ...wanted.map(page => new URL(page.final).pathname)])]
  const shutFor = (token: string) => paths.filter(each => !allowed(rulesFor(groups, token), each))
  for (const bot of REQUIRED.filter(bot => bot.robots !== false)) {
    const shut = shutFor(bot.token)
    if (shut.length)
      failures.push(`robots.txt disallows ${shut.slice(0, 3).join(', ')}${shut.length > 3 ? ` and ${shut.length - 3} more` : ''} for ${bot.token}`)
  }
  const training = BOTS.filter(bot => bot.role === 'training' && shutFor(bot.token).length).map(bot => bot.token)
  const unbound = REQUIRED.filter(bot => bot.robots === false && shutFor(bot.token).length).map(bot => bot.token)
  if (failures.length > 0) return { state: 'fail', evidence: failures.join('; ') }
  // What each one gets, asked for with its user agent from the checker's address. A firewall that refuses or challenges
  // that is treating it as an impersonator (it doesn't come from the crawler's published addresses): the real crawler may
  // well get the page. Some crawlers let through show there's no blanket "block AI bots" switch, so the rest are reported;
  // every one refused can't be told from that switch, so the check can't measure access and says so.
  const answers = await Promise.all(REQUIRED.map(async bot => ({ bot, ...(await fetchAs(asset.url as string, bot.ua)) })))
  const refused = answers.filter(answer => answer.status !== 200 || answer.challenged)
  const what = [...new Set(refused.map(answer => (answer.challenged ? 'a challenge' : answer.status || 'nothing')))].join(' or ')
  // refused with the secret sent: the site behind the firewall said no, or the firewall's bypass rule isn't working
  const secret = bypassed(asset.url)
  const despite = "though the checker sends the site's bypass secret: check the app's own user-agent rules, and that the firewall's bypass rule works"
  if (refused.length === answers.length)
    return {
      state: 'error',
      evidence: secret
        ? `robots.txt lets them in, but the site answers ${what} to every AI crawler's user agent, ${despite}`
        : `robots.txt lets them in, but the site answers ${what} to every AI crawler's user agent from the checker's address: a firewall's "block AI bots" setting and its refusing an impersonator look the same from here, so check that it lets the verified crawlers in`,
    }
  const notes = [
    training.length && `it shuts out ${training.join(', ')}, which train models: the owner's choice, which leaves AI search alone`,
    unbound.length && `it shuts out ${unbound.join(', ')}, which OpenAI says robots.txt may not apply to and which doesn't decide what ChatGPT search shows`,
  ].filter(Boolean)
  // what a person must look at: what the checker couldn't measure from its address
  const unmeasured: string[] = []
  // the requests to this site carried its bypass secret, whatever their user agent: its firewall lets them in for that
  if (secret)
    unmeasured.push(
      "the checker's requests carry this site's firewall bypass secret, so the check can't see what the crawlers get there without it: a person checks in the firewall's settings that it lets the verified AI search crawlers and assistants in, with no \"block AI bots\" rule on",
    )
  if (refused.length)
    unmeasured.push(
      `the site answers ${what} to ${refused.map(answer => answer.bot.token).join(', ')} ${
        secret
          ? `from the checker's address, ${despite}`
          : "from the checker's address, as a firewall does an impersonator: check that it lets the real crawlers in (verified bots)"
      }`,
    )
  if (!refused.length) {
    const urls = [asset.url, ...pages.map(page => page.final).filter(url => pathOf(url) !== pathOf(asset.url as string))]
    for (const url of [...new Set(urls)]) {
      let difference: string | undefined
      try {
        difference = await sameForUa(['oai-searchbot', 'perplexitybot'], url, asset.url)
      } catch (error) {
        // a browser turned away leaves nothing to compare with: said, not judged
        unmeasured.push(`${(error as Error).message}, so what the crawlers get wasn't compared with what a browser gets`)
        break
      }
      // another page to the crawler's user agent than to a browser, the firewall letting both through: cloaking
      if (difference) return { state: 'fail', evidence: difference }
    }
  }
  const source = robots.status === 200 ? robots.robots : `no robots.txt (${robots.status})`
  const allows = `${source} allows ${REQUIRED.filter(bot => !unbound.includes(bot.token))
    .map(bot => bot.token)
    .join(', ')} on ${paths.length} paths`
  const also = notes.length ? `; to improve: ${notes.join('; ')}` : ''
  if (unmeasured.length) return { state: 'manual', evidence: `${allows}; ${unmeasured.join('; ')}${also}` }
  return { state: 'pass', evidence: `${allows}${also}` }
}
