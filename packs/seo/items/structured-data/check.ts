import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether an `@context` names schema.org: the string, or an array or object holding it. */
const namesSchema = (context: Json | undefined): boolean =>
  typeof context === 'string'
    ? /^https?:\/\/schema\.org\/?$/i.test(context.trim())
    : Array.isArray(context)
      ? context.some(namesSchema)
      : isObject(context) && (namesSchema(context['@vocab']) || Object.values(context).some(value => typeof value === 'string' && namesSchema(value)))

/**
 * What is wrong with one JSON-LD block: it doesn't parse (a search engine then drops all of it), or a top-level node (each
 * of an `@graph`) has no schema.org `@context` (its own or the block's) or no `@type`, so it says nothing a search engine
 * can read as schema.org.
 */
export function blockProblems(text: string): string[] {
  let data: Json
  try {
    data = JSON.parse(text)
  } catch (error) {
    return [`a JSON-LD block isn't JSON (${(error as Error).message.slice(0, 80)}): search engines drop all of it`]
  }
  const problems: string[] = []
  const roots = Array.isArray(data) ? data : [data]
  for (const root of roots) {
    if (!isObject(root)) {
      problems.push('a JSON-LD block holds no object')
      continue
    }
    const graph = root['@graph']
    const nodes = Array.isArray(graph) ? graph : [root]
    for (const node of nodes) {
      if (!isObject(node)) continue
      const context = node['@context'] ?? root['@context']
      const type = node['@type']
      const name = typeof type === 'string' ? type : Array.isArray(type) ? type.join(', ') : 'a node'
      if (!namesSchema(context)) problems.push(`${name} has no schema.org @context`)
      if (!type || (Array.isArray(type) && !type.length))
        problems.push(`a node${typeof node.name === 'string' ? ` ("${node.name.slice(0, 40)}")` : ''} has no @type`)
    }
  }
  return problems
}

/** Every JSON-LD block on every crawled page parses, and each of its nodes names a schema.org @context and a @type. */
export default async function structuredData(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  let blocks = 0
  for (const page of pages) {
    const scripts = (await select(page.sent || page.html, 'script[type="application/ld+json" i]')).map(script => script.text.trim()).filter(Boolean)
    blocks += scripts.length
    const found = [...new Set(scripts.flatMap(blockProblems))]
    if (found.length) problems.push(`${pathOf(page.url)}: ${some(found, 2, '; ')}`)
  }
  if (!blocks) return { state: 'na', evidence: `no JSON-LD on ${pages.length} pages (whether the site should carry some is seo/organization's)` }
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${blocks} JSON-LD blocks on ${pages.length} pages)` }
  return { state: 'pass', evidence: `every JSON-LD block parses and names schema.org types (${blocks} blocks on ${pages.length} pages)` }
}
