import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { fold } from 'just-standards/sdk/places'
import { some } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'
import { htmlPages, quote } from '../../shared.ts'

/** The schema.org types of an article: a piece someone wrote, where a reader expects to see who. */
const ARTICLE = [
  'Article',
  'BlogPosting',
  'NewsArticle',
  'TechArticle',
  'ScholarlyArticle',
  'Report',
  'OpinionNewsArticle',
  'AnalysisNewsArticle',
  'ReviewNewsArticle',
]

/**
 * The page's own JSON-LD nodes: each block's top level and its `@graph`, plus a WebPage's `mainEntity`. Not every nested
 * node: a blog index lists its posts as BlogPosting items of an ItemList, and the index is no article.
 */
export async function ownNodes(html: string): Promise<Record<string, unknown>[]> {
  const nodes: Record<string, unknown>[] = []
  const add = (value: unknown) => {
    for (const node of Array.isArray(value) ? value : [value]) {
      if (!node || typeof node !== 'object') continue
      const record = node as Record<string, unknown>
      nodes.push(record)
      if (record['@graph']) add(record['@graph'])
      if (record.mainEntity) add(record.mainEntity)
    }
  }
  for (const block of await select(html, 'script[type="application/ld+json" i]')) {
    try {
      add(JSON.parse(block.text))
    } catch {
      // a block that doesn't parse declares nothing: seo/structured-data reports it
    }
  }
  return nodes
}

const typesOf = (node: Record<string, unknown>) =>
  (Array.isArray(node['@type']) ? node['@type'] : [node['@type']]).map(type => String(type ?? '').replace(/^.*[/#]/, ''))

/** Markup a theme uses for the byline it shows, when no author is declared. */
const BYLINE = '[rel~="author" i], [itemprop~="author" i], [class~="author" i], [class~="byline" i], [class*="post-author" i], [class*="entry-author" i]'

/** An author's names as written: a string, a node's `name`, or a list of either. */
export function authorNames(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : []
  if (Array.isArray(value)) return value.flatMap(authorNames)
  if (value && typeof value === 'object') return authorNames((value as { name?: unknown }).name)
  return []
}

export interface Article {
  /**
   * whether the page declares itself an article in Article-family JSON-LD. Not og:type: WordPress SEO plugins give every
   * page `article`, a contact page too.
   */
  article: boolean
  /** the authors the page declares: JSON-LD `author`, `<meta name="author">` */
  declared: string[]
  /** the text of a byline element a visitor sees */
  byline?: string
}

/** What a page says about being an article and who wrote it. */
export async function articleOf(html: string): Promise<Article> {
  const articles = (await ownNodes(html)).filter(node => typesOf(node).some(type => ARTICLE.includes(type)))
  const meta = (await select(html, 'meta[name="author" i]')).flatMap(tag => authorNames(tag.attrs.content))
  const declared = [...new Set([...articles.flatMap(node => authorNames(node.author)), ...meta])]
  // a byline counts only where a visitor reads it: its text is in the page's visible text, not in a hidden element
  const text = ` ${fold(await visibleText(html))} `
  const byline = (await select(html, `body ${BYLINE.split(', ').join(', body ')}`))
    .map(element => element.text.replace(/\s+/g, ' ').trim())
    .find(written => /\p{L}/u.test(written) && fold(written) && text.includes(` ${fold(written)} `))
  return { article: articles.length > 0, declared, byline }
}

/** What's wrong with an article's byline, or undefined when a visitor reads who wrote it. */
export async function bylineProblem(html: string, info: Article): Promise<string | undefined> {
  const text = ` ${fold(await visibleText(html))} `
  if (info.declared.length) {
    const shown = info.declared.filter(name => fold(name) && text.includes(` ${fold(name)} `))
    if (shown.length) return undefined
    return `names ${info.declared.map(name => quote(name, 40)).join(', ')} as its author in its markup, but a visitor doesn't read it on the page`
  }
  if (info.byline) return undefined
  return 'is an article with no author: none declared, and no byline on the page'
}

/** Article pages in the crawl say who wrote them, in text a visitor reads, the same author as their markup declares. */
export default async function bylines(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures: string[] = []
  let articles = 0
  for (const page of pages) {
    const info = await articleOf(page.html)
    if (!info.article) continue
    articles++
    const problem = await bylineProblem(page.html, info)
    if (problem) failures.push(`${pathOf(page.url)} ${problem}`)
  }
  if (articles === 0) return { state: 'na', evidence: `no article among ${pages.length} pages (no Article, BlogPosting or NewsArticle JSON-LD)` }
  if (failures.length) return { state: 'fail', evidence: `${failures.length} of ${articles} articles: ${some(failures)}` }
  return { state: 'pass', evidence: `every article names who wrote it in its visible text (${articles} of ${pages.length} pages are articles)` }
}
