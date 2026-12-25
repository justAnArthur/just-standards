import {
  type Context,
  get,
  hostOf,
  type Outcome,
  type Page,
  pathOf,
  resolve,
  sameUrl,
  sitemapOf,
  sitemapPages,
  spread,
  whyUnanswered,
} from 'just-standards/sdk'
import { answerOf, refusalAt, refused } from 'just-standards/sdk/firewall'
import { unlessUnread, standing } from 'just-standards/sdk/links'
import { htmlPages } from 'just-standards/sdk/seo'
import { decoded, some } from 'just-standards/sdk/site'
import { allowed, parseRobots, type Robots, rulesFor } from '../../robots.ts'

/** Sitemap URLs requested to see that they answer 200 without a redirect. */
const SAMPLE = 20
/** Child sitemaps of an index read, as many as the crawl reads to tell whether a page is listed. */
const CHILD_SITEMAPS = 50
const SHOWN = 3

const examples = (urls: string[]) => `${urls.slice(0, SHOWN).map(pathOf).join(', ')}${urls.length > SHOWN ? ` and ${urls.length - SHOWN} more` : ''}`

/** A listed URL as written on the site: its path, query and fragment. */
const spelt = (url: URL) => `${url.pathname}${url.search}${url.hash}`
/** One page however it's spelled: no `www.`, no case, no trailing slash, its query kept (`?page=2` is another page). */
const key = (url: URL) => `${url.hostname.replace(/^www\./, '')}${decoded(url.pathname).toLowerCase().replace(/\/$/, '')}${url.search}`

/** Sampled sitemap URLs that don't answer 200 on their own: a 404, a redirect, an error. */
async function health(own: string[]) {
  const checked = spread(own, SAMPLE)
  const statuses = await Promise.all(
    checked.map(async url => {
      try {
        const response = await get(url, { redirect: 'manual' })
        await response.body?.cancel()
        return { url, status: response.status, refused: refused(response.status, response.headers) }
      } catch {
        return { url, status: 0, refused: false }
      }
    }),
  )
  // a URL that refused the checker wasn't read: it leaves the sample, named in the evidence
  const unread = statuses.filter(entry => entry.refused)
  const broken = statuses.filter(entry => entry.status !== 200 && !entry.refused)
  const problem =
    broken.length > 0
      ? `${broken.length} of ${checked.length} sampled URLs don't answer 200: ${broken
          .slice(0, SHOWN)
          .map(b => `${b.url} → ${b.status || 'no answer'}`)
          .join(', ')}`
      : undefined
  return { checked: checked.length - unread.length, problem, unread: unread.map(entry => `${pathOf(entry.url)} (${entry.status})`) }
}

/**
 * How the sitemap spells its URLs: on one origin, without a fragment (search engines drop it), each page once and under one
 * spelling. Case, a query and the trailing slash are the site's to choose: `/Fleet` or `/blog?page=2` is a page of its own
 * when it answers 200 itself, which the sample checks.
 */
function hygiene(listed: string[]) {
  const urls = listed.flatMap(href => {
    try {
      return [new URL(href)]
    } catch {
      return []
    }
  })
  const problems: string[] = []
  const invalid = listed.length - urls.length
  if (invalid > 0) problems.push(`${invalid} entries aren't URLs`)
  const origins = new Map<string, number>()
  for (const url of urls) origins.set(url.origin, (origins.get(url.origin) ?? 0) + 1)
  if (origins.size > 1) problems.push(`URLs on ${origins.size} origins: ${[...origins].map(([origin, n]) => `${origin} (${n})`).join(', ')}`)
  const fragment = urls.filter(url => url.hash)
  if (fragment.length) problems.push(`${fragment.length} with a #fragment, which search engines drop: ${fragment.slice(0, SHOWN).map(spelt).join(', ')}`)
  const twice = new Map<string, number>()
  for (const href of listed) twice.set(href, (twice.get(href) ?? 0) + 1)
  const repeated = [...twice].filter(([, n]) => n > 1).map(([href]) => href)
  if (repeated.length) problems.push(`${repeated.length} listed more than once: ${examples(repeated)}`)
  const spellings = new Map<string, Set<string>>()
  for (const url of urls) spellings.set(key(url), (spellings.get(key(url)) ?? new Set()).add(url.href))
  const variants = [...spellings.values()].filter(set => set.size > 1).map(set => [...set].map(href => spelt(new URL(href))).join(' and '))
  if (variants.length) problems.push(`pages listed under several spellings: ${variants.slice(0, SHOWN).join('; ')}`)
  return problems
}

/** robots.txt as the site serves it; empty when there is none. `unread` when the host refused it to the checker. */
async function robotsOf(base: string, unread: string[]) {
  try {
    const response = await get(resolve('/robots.txt', base))
    if (refused(response.status, response.headers)) {
      await response.body?.cancel()
      unread.push('/robots.txt was refused')
      return ''
    }
    return response.ok ? await response.text() : (await response.body?.cancel(), '')
  } catch {
    return ''
  }
}

/**
 * Every URL the sitemaps list: each `Sitemap:` line of robots.txt (else `/sitemap.xml`), an index followed into its
 * children; undefined when there is none. Read here rather than taken from the crawl, whose `listed` doesn't say what the
 * sitemap holds; in a scan, each file is still asked for once.
 */
async function listedOf(base: string, robots: Robots) {
  const roots = robots.sitemaps.length ? robots.sitemaps : [await sitemapOf(base)]
  const lists = await Promise.all(roots.map(root => sitemapPages(root, CHILD_SITEMAPS)))
  return lists.some(Boolean) ? lists.flatMap(list => list ?? []) : undefined
}

/**
 * Pages the crawl reached by following the site's own links that the sitemap leaves out. A page kept out of the index
 * (the crawl's sample drops those), a redirect, or a path robots.txt disallows needn't be listed.
 */
function unlisted(pages: Page[], robots: Robots) {
  const rules = rulesFor(robots, '*')
  return pages
    .filter(page => page.via === 'link' && page.listed === false && page.status === 200 && sameUrl(page.final, page.url))
    .filter(page => allowed(rules, new URL(page.final).pathname))
    .map(page => page.url)
}

export default async function sitemap(ctx: Context): Promise<Outcome> {
  const { asset } = ctx
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  // A site that doesn't answer has no sitemap to judge: the shared crawl tells.
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const shut: string[] = []
  const robots = parseRobots(await robotsOf(asset.url, shut))
  const listed = await listedOf(asset.url, robots)
  if (!listed) {
    // a sitemap the host didn't let the checker read is not a missing one
    const root = robots.sitemaps[0] ?? (await sitemapOf(asset.url))
    let response: Response
    try {
      response = await get(root)
    } catch (error) {
      const reason = whyUnanswered(error)
      return { state: 'error', ...(reason ? { reason } : {}), evidence: `${root} did not respond (${(error as Error).message})` }
    }
    await response.body?.cancel()
    const turnedAway = await refusalAt(response, root, asset.url)
    if (turnedAway) return { state: 'error', reason: 'refused', evidence: `${root}: ${turnedAway}` }
    if (answerOf(response.status, response.headers) === 'unavailable')
      return { state: 'error', reason: 'unavailable', evidence: `${root} answered ${response.status}` }
    return { state: 'fail', evidence: `no sitemap: robots.txt names none and ${resolve('/sitemap.xml', asset.url)} doesn't answer` }
  }
  if (listed.length === 0) return { state: 'fail', evidence: 'the sitemap lists no URLs' }

  const host = hostOf(asset.url)
  const foreign = listed.filter(url => {
    try {
      return hostOf(url) !== host
    } catch {
      return true
    }
  })
  const own = listed.filter(url => !foreign.includes(url))
  const { checked, problem: broken, unread } = await health(own)
  const missing = unlisted(pages, robots)
  const problems = [
    foreign.length > 0 && `${foreign.length} of ${listed.length} URLs on another host (e.g. ${foreign[0]})`,
    broken,
    missing.length > 0 && `${missing.length} pages linked from the site aren't in it: ${examples(missing)}`,
    ...hygiene(listed),
  ].filter((entry): entry is string => !!entry)
  const linked = pages.filter(page => page.via === 'link').length
  const named = unread.length ? `; ${some(unread, 5, ', ')} refused the checker, not read` : ''
  const sample = `${listed.length} URLs, ${checked} sampled; ${linked} pages found by links${named}`
  if (problems.length > 0) {
    // a page left out of the sitemap may be one a refused robots.txt disallows; the rest is in the sitemap as read
    const findings = problems.map(text => ({ text, kind: text.includes("linked from the site aren't in it") ? ('missing' as const) : ('wrong' as const) }))
    const { named, kind } = standing(findings, shut)
    return unlessUnread({ state: 'fail', evidence: `the sitemap: ${some(named, 6)} (${sample})` }, shut, kind)
  }
  if (!checked && unread.length) return { state: 'error', reason: 'refused', evidence: `no sitemap URL was read (${sample})` }
  // without robots.txt, what it names and disallows isn't known
  return unlessUnread(
    { state: 'pass', evidence: `the sitemap: ${sample}, all listed; every sampled URL answers 200 on the site's host, each page once, under one spelling` },
    shut,
    'missing',
  )
}
