import { type Context, get, hostOf, type Outcome, type Page, pathOf, resolve, sameUrl, sitemapOf, sitemapPages, spread } from 'just-standards/sdk'
import { htmlPages } from 'just-standards/sdk/seo'
import { decoded, some } from 'just-standards/sdk/site'
import { allowed, parseRobots, type Robots, rulesFor } from '../../robots.ts'

/** Sitemap URLs requested to see that they answer 200 without a redirect. */
const SAMPLE = 20
/** Child sitemaps of an index read, as many as the crawl reads to tell whether a page is listed. */
const CHILD_SITEMAPS = 50
const SHOWN = 3

const examples = (urls: string[]) => `${urls.slice(0, SHOWN).map(pathOf).join(', ')}${urls.length > SHOWN ? ` and ${urls.length - SHOWN} more` : ''}`

/** One page however it's spelled: no `www.`, no case, no query, no trailing slash. */
const key = (url: URL) => `${url.hostname.replace(/^www\./, '')}${decoded(url.pathname).toLowerCase().replace(/\/$/, '')}`

/** Sampled sitemap URLs that don't answer 200 on their own: a 404, a redirect, an error. */
async function health(own: string[]) {
  const checked = spread(own, SAMPLE)
  const statuses = await Promise.all(
    checked.map(async url => {
      try {
        const response = await get(url, { redirect: 'manual' })
        await response.body?.cancel()
        return { url, status: response.status }
      } catch {
        return { url, status: 0 }
      }
    }),
  )
  const broken = statuses.filter(entry => entry.status !== 200)
  const problem =
    broken.length > 0
      ? `${broken.length} of ${checked.length} sampled URLs don't answer 200: ${broken
          .slice(0, SHOWN)
          .map(b => `${b.url} → ${b.status || 'no answer'}`)
          .join(', ')}`
      : undefined
  return { checked: checked.length, problem }
}

/** How the sitemap spells its URLs: one origin, lowercase, no query, one trailing-slash style, each page once. */
function hygiene(listed: string[], base: string) {
  const urls = listed.flatMap(href => {
    try {
      return [new URL(href)]
    } catch {
      return []
    }
  })
  const root = new URL(base).pathname.replace(/\/?$/, '/')
  const problems: string[] = []
  const invalid = listed.length - urls.length
  if (invalid > 0) problems.push(`${invalid} entries aren't URLs`)

  const origins = new Map<string, number>()
  for (const url of urls) origins.set(url.origin, (origins.get(url.origin) ?? 0) + 1)
  if (origins.size > 1) problems.push(`URLs on ${origins.size} origins: ${[...origins].map(([origin, n]) => `${origin} (${n})`).join(', ')}`)

  // Uppercase in the path, not in a percent escape: %C3%A1 is how á is spelled.
  const upper = urls.filter(url => /\p{Lu}/u.test(decoded(url.pathname)))
  if (upper.length) problems.push(`${upper.length} with uppercase letters: ${examples(upper.map(u => u.href))}`)

  const query = urls.filter(url => url.search || url.hash)
  if (query.length) problems.push(`${query.length} with a query string or fragment: ${examples(query.map(u => u.href))}`)

  // Only pages count: the root always ends in /, and a file (`/terms.pdf`) never does.
  const pages = urls.filter(url => url.pathname.replace(/\/?$/, '/') !== root && url.pathname !== '/' && !/\.[a-z0-9]{2,5}$/i.test(url.pathname))
  const slashed = pages.filter(url => url.pathname.endsWith('/'))
  const bare = pages.filter(url => !url.pathname.endsWith('/'))
  if (slashed.length && bare.length) {
    const [fewer, more] = slashed.length < bare.length ? [slashed, bare] : [bare, slashed]
    const style = fewer === slashed ? 'end in /' : "don't end in /"
    problems.push(`two trailing-slash styles: ${fewer.length} ${style} against ${more.length} (${examples(fewer.map(u => u.href))})`)
  }

  const twice = new Map<string, number>()
  for (const href of listed) twice.set(href, (twice.get(href) ?? 0) + 1)
  const repeated = [...twice].filter(([, n]) => n > 1).map(([href]) => href)
  if (repeated.length) problems.push(`${repeated.length} listed more than once: ${examples(repeated)}`)
  const spellings = new Map<string, Set<string>>()
  for (const url of urls) spellings.set(key(url), (spellings.get(key(url)) ?? new Set()).add(url.href))
  const variants = [...spellings.values()].filter(set => set.size > 1).map(set => [...set].map(pathOf).join(' and '))
  if (variants.length) problems.push(`pages listed under several spellings: ${variants.slice(0, SHOWN).join('; ')}`)
  return problems
}

/** robots.txt as the site serves it now; empty when there is none. */
async function robotsOf(base: string) {
  try {
    const response = await get(resolve('/robots.txt', base))
    return response.ok ? await response.text() : (await response.body?.cancel(), '')
  } catch {
    return ''
  }
}

/**
 * Every URL the sitemaps list: each `Sitemap:` line of robots.txt (else `/sitemap.xml`), an index followed into its
 * children; undefined when there is none. Read fresh, not from the crawl's copy: the sitemap is what this item judges.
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
  const robots = parseRobots(await robotsOf(asset.url))
  const listed = await listedOf(asset.url, robots)
  if (!listed) return { state: 'fail', evidence: `no sitemap: robots.txt names none and ${resolve('/sitemap.xml', asset.url)} doesn't answer` }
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
  const { checked, problem: broken } = await health(own)
  const missing = unlisted(pages, robots)
  const problems = [
    foreign.length > 0 && `${foreign.length} of ${listed.length} URLs on another host (e.g. ${foreign[0]})`,
    broken,
    missing.length > 0 && `${missing.length} pages linked from the site aren't in it: ${examples(missing)}`,
    ...hygiene(listed, asset.url),
  ].filter((entry): entry is string => !!entry)
  const linked = pages.filter(page => page.via === 'link').length
  const sample = `${listed.length} URLs, ${checked} sampled; ${linked} pages found by links`
  if (problems.length > 0) return { state: 'fail', evidence: `the sitemap: ${some(problems, 6)} (${sample})` }
  return { state: 'pass', evidence: `the sitemap: ${sample}, all listed; every sampled URL answers 200, spelled one way, each page once` }
}
