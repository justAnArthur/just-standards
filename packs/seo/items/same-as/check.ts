import { type Context, type Outcome, select } from 'just-standards/sdk'
import { pagesFound } from 'just-standards/sdk/links'
import { anchorsOf, decoded, homePage, some } from 'just-standards/sdk/site'
import { type JsonLdNode, ownJsonLdNodes, propertyText } from 'just-standards/sdk/text'

/** Where an organisation keeps a profile, and the paths there that are none: a share button, an advertisement, a post, the front page. */
const PROFILES = [
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'tiktok.com',
  'pinterest.com',
  'github.com',
  'gitlab.com',
  'bsky.app',
  'threads.net',
  'threads.com',
  'xing.com',
  'crunchbase.com',
  'wikipedia.org',
  'wikidata.org',
  'trustpilot.com',
  'tripadvisor.com',
  'vimeo.com',
]
const NOT_PROFILE =
  /^\/?$|^\/(?:sharer|share|intent|dialog|plugins|tr|hashtag|search|watch|shorts|playlist|embed|p|reel|reels|posts|status|login|signup|home|explore|privacy|policies|policy|legal|help|about|ads|business|settings|features|pricing|pin|r\.php|l\.php|share\.php|sharer\.php|shareArticle|feed|sharing)(?:\/|$)/i

const hostOf = (url: URL) => url.hostname.replace(/^(?:www|m|[a-z]{2}(?:-[a-z]{2})?)\./, '')

/** A profile's address in one spelling: `https://www.facebook.com/Acme/?ref=x` and `facebook.com/acme`. */
export function profileKey(href: string) {
  if (!URL.canParse(href)) return undefined
  const url = new URL(href)
  const host = hostOf(url)
    .replace(/^twitter\.com$/, 'x.com')
    .replace(/^threads\.com$/, 'threads.net')
  if (!/^https?:$/.test(url.protocol) || !(PROFILES.includes(host) || host === 'x.com')) return undefined
  // facebook's numbered profiles are told apart by their query
  const id = url.pathname === '/profile.php' ? url.searchParams.get('id') : undefined
  if (!id && NOT_PROFILE.test(url.pathname)) return undefined
  return `${host}${id ? `/${id}` : decoded(url.pathname).replace(/\/+$/, '').toLowerCase()}`
}

/** The profiles a page links in its header or footer: where a site puts its own, unlike a link inside an article. */
export async function ownProfiles(html: string, home: string) {
  const header = (await select(html, 'header a[href], [role="banner"] a[href]')).map(({ attrs }) => attrs.href ?? '')
  const footer = (await anchorsOf(html)).filter(link => link.inFooter).map(link => link.href)
  const own = new Map<string, string>()
  for (const href of [...header, ...footer]) {
    const url = URL.canParse(href, home) ? new URL(href, home).href : ''
    const key = profileKey(url)
    if (key) own.set(key, url)
  }
  return own
}

/** Things a site's data is about that aren't who runs it: an article or its author, a product, the page itself. */
const NOT_OPERATOR =
  /^(?:Person|WebSite|WebPage|.*Page|.*Article|.*Posting|Product.*|Offer|.*Offer|ImageObject|VideoObject|BreadcrumbList|ListItem|Event|Review|Recipe|Course|SoftwareApplication|WebApplication|SearchAction|CreativeWork)$/

const typesOf = (node: JsonLdNode) => [node['@type']].flat().filter((type): type is string => typeof type === 'string')

/** The nodes of the home page's data that stand for who runs the site: an organisation of any type, else the person whose site it is. */
export function operatorsOf(nodes: JsonLdNode[]) {
  const all = [...nodes, ...nodes.flatMap(node => [node.publisher].flat().filter((value): value is JsonLdNode => !!value && typeof value === 'object'))]
  const organisations = all.filter(node => typesOf(node).some(type => !NOT_OPERATOR.test(type)))
  if (organisations.length) return organisations
  // a personal site: the page says whom it is about
  const people = all.filter(node => typesOf(node).includes('Person'))
  return people.length === 1 ? people : []
}

const letters = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .replace(/\p{M}+/gu, '')

/** Whether a profile's address carries the site's name (its host, its operator's or its own), so it is no web studio's credit in the footer. */
export function isNamedFor(key: string, names: string[]) {
  const handle = letters(
    key
      .split('/')
      .slice(1)
      .filter(part => !['company', 'in', 'c', 'channel', 'user', 'pages', 'school', 'profile'].includes(part))
      .join(''),
  )
  return handle.length >= 3 && names.map(letters).some(name => name.length >= 3 && (handle.includes(name) || name.includes(handle)))
}

/** What is wrong with one `sameAs` value: it is no address of a page about the organisation elsewhere. */
export function entryProblem(entry: unknown, home: string) {
  if (typeof entry !== 'string' || !entry.trim()) return 'has an empty entry'
  if (!URL.canParse(entry.trim()) || !/^https?:$/.test(new URL(entry.trim()).protocol)) return `names "${entry}", which is no web address`
  const url = new URL(entry.trim())
  if (PROFILES.includes(hostOf(url)) && /^\/?$/.test(url.pathname) && !url.search) return `names ${entry}, the front page of a network and no profile`
  // the site's own address says nothing; another host of the same platform (acme.github.io) may
  if (url.hostname.replace(/^www\./, '') === new URL(home).hostname.replace(/^www\./, '')) return `names ${entry}, a page of your own site`
}

/**
 * The profiles a site links as its own are in its data as `sameAs`, so a program can tell this organisation from another of
 * the same name; and what `sameAs` names is a page about it somewhere else. A site without profiles owes nothing.
 */
export default async function sameAs(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const home = response.url || (ctx.asset.url as string)
  const html = await response.text()
  const operators = operatorsOf(await ownJsonLdNodes(html))
  const entries = operators.flatMap(node => [node.sameAs].flat().filter(value => value !== undefined && value !== null))
  const linked = await ownProfiles(html, home)
  if (!entries.length && !linked.size) return { state: 'na', evidence: "the home page's header and footer link no profile on another site" }
  const fail = (evidence: string): Outcome => ({ state: 'fail', evidence, ...pagesFound([{ page: { url: home } }]) })
  const wrong = [...new Set(entries.flatMap(entry => entryProblem(entry, home) ?? []))]
  if (wrong.length) return fail(`the list of your profiles that the home page gives search engines ${some(wrong, 3)}`)
  const named = new Set(entries.map(entry => profileKey(String(entry).trim())))
  const missing = [...linked].filter(([key]) => !named.has(key))
  const shown = some(
    missing.map(([, url]) => url),
    4,
    ', ',
  )
  if (entries.length)
    return {
      state: 'pass',
      evidence: `the home page tells search engines about ${entries.length} of your pages elsewhere${missing.length ? `; not about ${shown}` : ''}`,
    }
  const names = [
    new URL(home).hostname.replace(/^www\./, '').split('.')[0] ?? '',
    ...operators.map(node => propertyText(node.name) ?? ''),
    (await select(html, 'meta[property="og:site_name"]'))[0]?.attrs.content ?? '',
    ...((await select(html, 'title'))[0]?.text ?? '').split(/\s[|–—·:-]\s/),
  ]
  const own = missing.filter(([key]) => isNamedFor(key, names)).map(([, url]) => url)
  if (own.length) return fail(`the home page links ${some(own, 4, ', ')}, but doesn't tell search engines that these are your profiles (sameAs)`)
  return { state: 'manual', evidence: `the home page links ${shown}: if these are your profiles, search engines aren't told so (sameAs)` }
}
