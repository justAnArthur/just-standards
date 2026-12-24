import type { CouldntMeasureReason, Crawler } from '../../workspace/index.ts'
import { get, mitigation, refused, refusedAt, withChecker } from '../expect.ts'
import { select } from './html.ts'
import { normalize, visibleText } from './text.ts'

/** A desktop Chrome: what a visitor's browser sends. */
export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'

/** Each crawler's published user agent. */
export const CRAWLER_UA: Record<Crawler, string> = {
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  'oai-searchbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
  claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  perplexitybot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  ccbot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
  applebot:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
}

/** The check can't say either way: its outcome is an error, not a pass or a fail, with why where the thrower knows. */
export class Unverifiable extends Error {
  constructor(
    message: string,
    readonly reason?: CouldntMeasureReason,
  ) {
    super(message)
  }
}

/** Under this share of shared words, two copies of a page are different pages. */
const SAME_TEXT = 0.7

interface Snapshot {
  status: number
  headers: Headers
  /** the firewall's answer instead of the page */
  challenged: boolean
  robots: string
  canonical: string
  title: string
  words: Set<string>
}

async function snapshot(url: string, userAgent: string): Promise<Snapshot | string> {
  let response: Response
  try {
    // a request of its own: the two answers are compared, so neither may be one a check got minutes ago
    response = await get(url, { headers: { 'user-agent': withChecker(userAgent) }, cache: 'no-store' })
  } catch (error) {
    return `did not respond (${(error as Error).message})`
  }
  const challenged = !!mitigation(response.headers)
  const html = /html/.test(response.headers.get('content-type') ?? '') ? await response.text() : (await response.body?.cancel(), '')
  const first = async (selector: string, attr?: string) => {
    const [element] = await select(html, selector)
    return normalize((attr ? element?.attrs[attr] : element?.text) ?? '')
  }
  const robots = [response.headers.get('x-robots-tag') ?? '', await first('meta[name="robots" i]', 'content')].join(' ').trim()
  return {
    status: response.status,
    headers: response.headers,
    challenged,
    robots: normalize(robots),
    canonical: await first('link[rel="canonical"]', 'href'),
    title: await first('head > title'),
    words: new Set(
      normalize(await visibleText(html))
        .split(' ')
        .filter(word => word.length > 2),
    ),
  }
}

/** The share of the larger set's words the two share: 1 for the same text. */
const overlap = (a: Set<string>, b: Set<string>) => {
  const larger = Math.max(a.size, b.size)
  if (larger === 0) return 1
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / larger
}

/**
 * Whether each crawler gets the page a browser gets: the same status, robots directives, canonical, title and, give or
 * take what changes on every load, the same text. `home` is the home page of the site `url` is on. A firewall challenge to a crawler is skipped: real crawlers come
 * from addresses the firewall verifies, which the checker can't. The first difference, or undefined.
 */
export async function sameForUa(crawlers: Crawler[], url: string, home = url) {
  const browser = await snapshot(url, BROWSER_UA)
  if (typeof browser === 'string') return `${url} ${browser}`
  // A firewall that turns the checker's browser away leaves nothing to compare with.
  if (browser.challenged || (await refusedAt(browser, url, home)))
    throw new Unverifiable(`${url} answered a browser ${browser.status}: the host's firewall turned the checker away`, 'refused')
  for (const crawler of crawlers) {
    const bot = await snapshot(url, CRAWLER_UA[crawler])
    if (typeof bot === 'string') return `${url} ${bot} for ${crawler}`
    // A crawler's name from the checker's address is a fake crawler to a firewall that checks addresses: real ones pass it.
    if (bot.challenged || refused(bot.status)) continue
    if (bot.status !== browser.status) return `${url} answers ${crawler} ${bot.status}, a browser ${browser.status}`
    if (bot.robots !== browser.robots)
      return `${url} tells ${crawler} "${bot.robots || 'nothing'}" in its robots directives, a browser "${browser.robots || 'nothing'}"`
    if (bot.canonical !== browser.canonical) return `${url} gives ${crawler} another canonical than a browser`
    if (bot.title !== browser.title) return `${url} gives ${crawler} another title than a browser`
    const shared = overlap(bot.words, browser.words)
    if (shared < SAME_TEXT) return `${url} serves ${crawler} other text than a browser (${Math.round(shared * 100)} % of words shared)`
  }
}
