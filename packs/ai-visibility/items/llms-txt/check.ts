import { type Context, get, type Outcome, pathOf, resolve, select } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { sniff } from 'just-standards/sdk/image'
import { homePage, pool, short, some } from 'just-standards/sdk/site'

/** Links of the file that are checked, at most: each must answer on the site. */
const LINKS = 40
/** Links on the site's own host the file needs at least: a map of one link maps nothing. */
const MIN_OWN_LINKS = 3
/** Of the sections the home page's navigation links, the share the file must link. */
const SECTIONS_SHARE = 0.5
const CONCURRENCY = 4

/** The parts of an llms.txt (llmstxt.org): the `# H1` name, the `> ` summary, and the Markdown links. */
export function parseLlms(text: string) {
  const lines = text.split(/\r?\n/)
  const first = lines.find(line => line.trim())
  const title = first?.match(/^#\s+(.+?)\s*$/)?.[1]
  const summary = lines.find(line => /^>\s*\S/.test(line))?.replace(/^>\s*/, '')
  const links = [...text.matchAll(/\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)/g)].map(match => ({ text: (match[1] as string).trim(), href: match[2] as string }))
  return { title, summary, links }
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

/** What's wrong with a link of the file: it doesn't answer 200 on the site. */
async function linkProblem(url: string) {
  try {
    const response = await get(url)
    await response.body?.cancel()
    if (challenged(response)) return undefined
    if (response.status !== 200) return `${pathOf(url)} answers ${response.status}`
    if (response.url && response.url !== url && keyOf(response.url) === keyOf(resolve('/', url))) return `${pathOf(url)} redirects to the home page`
  } catch (error) {
    return `${pathOf(url)} does not respond (${(error as Error).message})`
  }
}

/**
 * /llms.txt is a real map of the site: a text file (not a page the router serves for any path) whose `# H1` names the
 * site, whose links point at the site's own pages that answer 200, and which links at least half the sections the home
 * page's navigation has.
 */
export default async function llmsTxt(ctx: Context): Promise<Outcome> {
  const page = await homePage(ctx)
  if (!(page instanceof Response)) return page
  const home = page.url || (ctx.asset.url as string)
  const homeHtml = await page.text()
  const url = resolve('/llms.txt', ctx.asset.url as string)
  let text: string
  try {
    const response = await get(url)
    const blocked = challenged(response)
    if (blocked) return { state: 'error', evidence: blocked }
    if (response.status !== 200) {
      await response.body?.cancel()
      return { state: 'fail', evidence: `${url} answered ${response.status}` }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    const format = sniff(bytes)
    if (format !== 'text') return { state: 'fail', evidence: `${url} is ${format === 'empty' ? 'empty' : `${format}`}, not a Markdown text file` }
    text = new TextDecoder().decode(bytes)
  } catch (error) {
    return { state: 'error', evidence: `${url} did not respond (${(error as Error).message})` }
  }

  const { title, links } = parseLlms(text)
  const problems: string[] = []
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
          const target = new URL(link.href, url)
          return /^https?:$/.test(target.protocol) && target.hostname.replace(/^www\./, '') === host ? [target.href.replace(/#.*$/, '')] : []
        } catch {
          return []
        }
      }),
    ),
  ]
  if (own.length < MIN_OWN_LINKS) problems.push(`it links ${own.length} of the site's pages, under ${MIN_OWN_LINKS}`)
  const broken = (await pool(own.slice(0, LINKS), CONCURRENCY, linkProblem)).filter((problem): problem is string => !!problem)
  if (broken.length) problems.push(`${broken.length} of its links don't answer: ${some(broken, 3, ', ')}`)

  const sections = await sectionsOf(homeHtml, home)
  const linked = new Set(own.map(keyOf))
  const covered = sections.filter(section => linked.has(section))
  if (sections.length >= 2 && covered.length < Math.ceil(sections.length * SECTIONS_SHARE)) {
    const missing = sections.filter(section => !linked.has(section)).map(section => `/${section.split('/').slice(1).join('/')}`)
    problems.push(`it links ${covered.length} of the ${sections.length} sections the home page's navigation has (missing ${some(missing, 4, ', ')})`)
  }
  if (problems.length) return { state: 'fail', evidence: `${url}: ${problems.join('; ')}` }
  return {
    state: 'pass',
    evidence: `${url}: "${short(title ?? '')}", ${own.length} links to the site's pages, all answering; it links ${covered.length} of the ${sections.length} sections the home page's navigation has`,
  }
}
