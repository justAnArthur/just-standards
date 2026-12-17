import { type Context, documentBase, hostOf, type Outcome, type Page, pathOf, sameUrl, select } from 'just-standards/sdk'
import { htmlPages, isHome, some } from 'just-standards/sdk/seo'
import { type JsonLdNode, jsonLdNodes, nodesOfType, propertyText, shownOn, visibleText } from 'just-standards/sdk/text'

/** A path without its trailing slash, for comparing ancestors: `/fleet/` and `/fleet` are one place. */
const trimmed = (path: string) => path.replace(/\/+$/, '')

/** `ancestor` is `path` itself or a folder above it: `/fleet` above `/fleet/van`, `/` above everything. */
const isAncestor = (ancestor: string, path: string) =>
  trimmed(ancestor) === '' || trimmed(path) === trimmed(ancestor) || trimmed(path).startsWith(`${trimmed(ancestor)}/`)

/** A ListItem's URL: `item` as a string, or the `@id` or `url` of `item` as a node. */
function urlOf(entry: JsonLdNode) {
  const target = entry.item
  if (typeof target === 'string') return target.trim() || undefined
  if (target && typeof target === 'object') return propertyText((target as JsonLdNode)['@id']) ?? propertyText((target as JsonLdNode).url)
}

const nameOf = (entry: JsonLdNode) =>
  propertyText(entry.name) ?? (entry.item && typeof entry.item === 'object' ? propertyText((entry.item as JsonLdNode).name) : undefined)

/**
 * What is wrong with one BreadcrumbList on `page`: Google's required fields, and a trail that is the page's real place
 * in the site: from a home page down the page's own URL path, ending at the page, each crumb's name written on the page.
 */
function listProblem(list: JsonLdNode, page: Page, base: string, text: string) {
  const raw = list.itemListElement
  const entries = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((entry): entry is JsonLdNode => !!entry && typeof entry === 'object')
  if (entries.length < 2) return `has ${entries.length || 'no'} item${entries.length === 1 ? '' : 's'}: a trail starts at the home page and ends at this one`
  const positions = entries.map(entry => Number(entry.position))
  if (positions.some((position, i) => position !== i + 1)) return `positions are ${positions.join(', ')}, not 1 to ${entries.length} in order`
  const here = new URL(page.final)
  const from = documentBase(page.html, page.final)
  for (const [i, entry] of entries.entries()) {
    const name = nameOf(entry)
    if (!name) return `item ${i + 1} has no name`
    if (!shownOn(name, text)) return `item ${i + 1} "${name}" isn't written on the page: the visible breadcrumbs say otherwise`
    const last = i === entries.length - 1
    const url = urlOf(entry)
    if (!url) {
      if (last) continue
      return `item ${i + 1} "${name}" has no item URL`
    }
    let target: URL
    try {
      target = new URL(url, from)
    } catch {
      return `item ${i + 1} "${name}" has the URL "${url}", which isn't one`
    }
    if (hostOf(target.href) !== hostOf(base)) return `item ${i + 1} "${name}" is on ${target.host}, not the site`
    if (i === 0 && !isHome(target.href, base)) return `item 1 "${name}" is ${pathOf(target.href)}, not a home page`
    if (last && !sameUrl(target.href, page.final)) return `the last item "${name}" is ${pathOf(target.href)}, not this page`
    if (!isAncestor(target.pathname, here.pathname)) return `item ${i + 1} "${name}" is ${pathOf(target.href)}, which isn't on this page's path`
  }
}

export default async function breadcrumbs(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const base = ctx.asset.url as string
  const inner = pages.filter(page => !isHome(page.final, base))
  // a site of one page has no place to show: not applicable, never a pass
  if (inner.length === 0) return { state: 'na', evidence: `no inner pages among the ${pages.length} crawled: a site of one page has no trail` }

  const without: string[] = []
  const problems: string[] = []
  for (const page of inner) {
    const path = pathOf(page.url)
    const { nodes, invalid } = await jsonLdNodes(page.html)
    const lists = nodesOfType(nodes, ['BreadcrumbList'])
    if (lists.length === 0) {
      // microdata breadcrumbs sit on the visible trail itself: two crumbs at least
      const crumbs = await select(page.html, '[itemtype$="BreadcrumbList"] [itemprop="itemListElement"]')
      if (crumbs.length >= 2) continue
      without.push(invalid.length ? `${path} (${invalid.length} JSON-LD block${invalid.length > 1 ? 's' : ''} don't parse)` : path)
      continue
    }
    const text = await visibleText(page.html)
    // every list holds: a correct one doesn't hide a junk one
    const problem = lists.map(list => listProblem(list, page, base, text)).find(Boolean)
    if (problem) problems.push(`${path}: BreadcrumbList ${problem}`)
  }

  if (without.length) problems.unshift(`${without.length} of ${inner.length} inner pages have no BreadcrumbList: ${some(without, 4, ', ')}`)
  const sample = `${inner.length} inner pages`
  if (problems.length > 0) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every inner page carries a breadcrumb trail down its own path, written on the page (${sample})` }
}
