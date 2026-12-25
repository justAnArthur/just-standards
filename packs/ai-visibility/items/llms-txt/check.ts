import { type Context, get, type Outcome, pathOf, resolve, select } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal, challenged } from 'just-standards/sdk/firewall'
import { sniff } from 'just-standards/sdk/image'
import { homePage, pool, short, some } from 'just-standards/sdk/site'

/** Links of the file that are checked, at most: each must answer on the site. */
const LINKS = 40
/** Links on the site's own host the file needs at least: a map of one link maps nothing. */
const MIN_OWN_LINKS = 3
/** Of the sections the home page's navigation links, the share the file must link. */
const SECTIONS_SHARE = 0.5
const CONCURRENCY = 4
/** Past this many characters an agent truncates the file (the spec asks it to fit in context). */
const MAX_CHARS = 100_000
/** A path no site has: where it answers 200, a link answering the same page is a soft 404, not a page. */
const MISSING = '/standards-check-missing-page-7f3a'

/**
 * The parts of an llms.txt (llmstxt.org v2.1): the `# H1` name, the `> ` summary, the optional `Base URL:` line of the top
 * section (before the first `## `), and the Markdown links.
 */
export function parseLlms(text: string) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const first = lines.find(line => line.trim())
  const title = first?.match(/^#\s+(.+?)\s*$/)?.[1]
  const summary = lines.find(line => /^>\s*\S/.test(line))?.replace(/^>\s*/, '')
  const top = lines
    .slice(
      0,
      Math.max(
        0,
        lines.findIndex(line => /^##\s/.test(line)),
      ),
    )
    .concat(lines.some(line => /^##\s/.test(line)) ? [] : lines)
  const base = top.map(line => line.match(/^Base URL:\s*(\S+)\s*$/i)?.[1]).find(Boolean)
  const links = [...text.matchAll(/\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)/g)].map(match => ({ text: (match[1] as string).trim(), href: match[2] as string }))
  return { title, summary, base: base ? base.replace(/\/?$/, '/') : undefined, links }
}

const keyOf = (url: string) => {
  const { hostname, pathname } = new URL(url)
  return `${hostname.replace(/^www\./, '')}${pathname.replace(/\/$/, '')}`
}
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length > 2)

/** The site's sections: the distinct pages its home page's header and navigation link, on its own host. */
export async function sectionsOf(html: string, home: string) {
  const host = new URL(home).hostname.replace(/^www\./, '')
  const nav = await select(html, 'header a[href], nav a[href], [role="navigation"] a[href]')
  const sections = new Set<string>()
  for (const link of nav) {
    try {
      const url = new URL(link.attrs.href ?? '', home)
      if (
        !/^https?:$/.test(url.protocol) ||
        url.hostname.replace(/^www\./, '') !== host ||
        url.pathname.replace(/\/$/, '') === new URL(home).pathname.replace(/\/$/, '')
      )
        continue
      sections.add(keyOf(url.href))
    } catch {
      // not a link
    }
  }
  return [...sections].slice(0, 12)
}

/** A page's text, for telling one page from another: tags and spaces dropped. */
const bodyKey = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The body the site answers 200 with for a path it doesn't have, or undefined when it answers a real 404. */
async function softNotFound(origin: string) {
  try {
    const response = await get(resolve(MISSING, origin))
    if (response.status !== 200) {
      await response.body?.cancel()
      return undefined
    }
    return bodyKey(await response.text())
  } catch {
    return undefined
  }
}

/** What's wrong with a link of the file: it doesn't answer 200 on the site, or answers the home page or the not-found page. */
async function linkProblem(url: string, home: string, missing: string | undefined, unread: string[]) {
  try {
    // its body is held to the home page's, read for this check too
    const response = await get(url, { cache: 'no-store' })
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      unread.push(`${pathOf(url)}: ${turnedAway}`)
      return undefined
    }
    if (response.status !== 200) {
      await response.body?.cancel()
      return `${pathOf(url)} answers ${response.status}`
    }
    // the origin's root, not resolve('/', url), which resolves under the link's own path
    const root = keyOf(new URL('/', url).href)
    if (response.url && response.url !== url && keyOf(response.url) === root) {
      await response.body?.cancel()
      return `${pathOf(url)} redirects to the home page`
    }
    const body = bodyKey(await response.text())
    if (keyOf(url) !== root && body && body === home) return `${pathOf(url)} answers the home page`
    if (missing && body === missing) return `${pathOf(url)} answers the site's not-found page with 200`
  } catch (error) {
    return `${pathOf(url)} does not respond (${(error as Error).message})`
  }
}

/**
 * The llms.txt files that may cover `asset`, most specific first: the spec puts one at the root or at any subpath, each
 * covering the URLs under its path, and has an agent use the most specific one.
 */
export function llmsCandidates(asset: string) {
  const url = new URL(asset)
  const parts = url.pathname.split('/').filter(Boolean)
  // a path ending in a file name (no trailing slash) lives in its folder
  if (!url.pathname.endsWith('/')) parts.pop()
  return parts.map((_, i) => new URL(`/${parts.slice(0, parts.length - i).join('/')}/llms.txt`, url).href).concat(new URL('/llms.txt', url).href)
}

/**
 * /llms.txt is a real map of the site: a text file (not a page the router serves for any path) under 100,000 characters,
 * whose `# H1` names the site, whose links (relative ones resolved against its `Base URL:` line, else its own URL) point at
 * the site's own pages that answer 200 with a page of their own (not the home page, not a soft 404), and which links at
 * least half the sections the home page's navigation has.
 */
export default async function llmsTxt(ctx: Context): Promise<Outcome> {
  const page = await homePage(ctx, { cache: 'no-store' })
  if (!(page instanceof Response)) return page
  const home = page.url || (ctx.asset.url as string)
  const homeHtml = await page.text()
  let url = ''
  let text: string
  try {
    // the most specific file that covers the asset: under its own path first, then each parent's, up to the root
    const candidates = llmsCandidates(ctx.asset.url as string)
    let response: Response | undefined
    const missing: string[] = []
    for (const candidate of candidates) {
      const answer = await get(candidate)
      const blocked = refusal(answer)
      if (blocked) {
        const plain = (answer.status === 401 || answer.status === 403) && !challenged(answer)
        const said = plain ? `${candidate} answers ${answer.status} to an address that may not exist; 404 would be right` : `${candidate}: ${blocked}`
        return { state: 'error', reason: 'refused', evidence: said }
      }
      if (answer.status === 200) {
        url = candidate
        response = answer
        break
      }
      await answer.body?.cancel()
      missing.push(`${candidate} answered ${answer.status}`)
    }
    if (!response) return { state: 'fail', evidence: missing.join('; ') }
    const bytes = new Uint8Array(await response.arrayBuffer())
    const format = sniff(bytes)
    if (format !== 'text') return { state: 'fail', evidence: `${url} is ${format === 'empty' ? 'empty' : `${format}`}, not a Markdown text file` }
    text = new TextDecoder().decode(bytes)
  } catch (error) {
    return { state: 'error', evidence: `${url} did not respond (${(error as Error).message})` }
  }

  const { title, base, links } = parseLlms(text)
  const problems: string[] = []
  if (text.length > MAX_CHARS)
    problems.push(
      `it is ${text.length} characters, over ${MAX_CHARS}: agents cut it there, so move the detail behind its links (llms-full.txt, a section's own llms.txt)`,
    )
  // the H1 names the site: a word of the home page's title, its site name or its host
  const siteName = [
    (await select(homeHtml, 'title'))[0]?.text ?? '',
    (await select(homeHtml, 'meta[property="og:site_name"]'))[0]?.attrs.content ?? '',
    new URL(home).hostname.replace(/^www\./, '').split('.')[0] ?? '',
  ].join(' ')
  if (!title) problems.push('it does not start with a "# " heading naming the site')
  else if (!words(title).some(word => words(siteName).includes(word)))
    problems.push(`its heading "${short(title)}" doesn't name the site (its title, site name or host)`)

  const host = new URL(home).hostname.replace(/^www\./, '')
  const own = [
    ...new Set(
      links.flatMap(link => {
        try {
          // relative links resolve against the Base URL line when the file has one (v2.1), else against the file's URL
          const target = new URL(link.href, base ?? url)
          return /^https?:$/.test(target.protocol) && target.hostname.replace(/^www\./, '') === host ? [target.href.replace(/#.*$/, '')] : []
        } catch {
          return []
        }
      }),
    ),
  ]
  if (own.length < MIN_OWN_LINKS) problems.push(`it links ${own.length} of the site's pages, under ${MIN_OWN_LINKS}`)
  const [homeKey, missing] = [bodyKey(homeHtml), await softNotFound(home)]
  const unread: string[] = []
  const broken = (await pool(own.slice(0, LINKS), CONCURRENCY, link => linkProblem(link, homeKey, missing, unread))).filter(
    (problem): problem is string => !!problem,
  )
  if (broken.length) problems.push(`${broken.length} of its links don't answer: ${some(broken, 3, ', ')}`)

  const sections = await sectionsOf(homeHtml, home)
  // a link to a page's markdown twin (llmstxt.org: `page.md`, `page/index.md`) covers the page
  const linked = new Set(own.map(link => keyOf(link).replace(/(\/index)?(\.html)?\.md$/, '')))
  const covered = sections.filter(section => linked.has(section))
  if (sections.length >= 2 && covered.length < Math.ceil(sections.length * SECTIONS_SHARE)) {
    const missing = sections.filter(section => !linked.has(section)).map(section => `/${section.split('/').slice(1).join('/')}`)
    problems.push(`it links ${covered.length} of the ${sections.length} sections the home page's navigation has (missing ${some(missing, 4, ', ')})`)
  }
  if (problems.length) return { state: 'fail', evidence: `${url}: ${problems.join('; ')}` }
  if (unread.length) return unlessUnread({ state: 'pass', evidence: url }, unread, 'missing')
  return {
    state: 'pass',
    evidence: `${url}: "${short(title ?? '')}", ${own.length} links to the site's pages, all answering; it links ${covered.length} of the ${sections.length} sections the home page's navigation has`,
  }
}
