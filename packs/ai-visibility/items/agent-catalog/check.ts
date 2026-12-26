import type { Context, Outcome } from 'just-standards/sdk'
import { pagesFound } from 'just-standards/sdk/links'
import { homePage, pool, some } from 'just-standards/sdk/site'
import { type ArdEntry, ardEntries, type Catalog, catalogsOf, linksetLinks } from '../../catalogs.ts'
import { answered, isRecord, read } from '../../read.ts'

const MAX_TARGETS = 20
const CONCURRENCY = 4
const MEDIA_TYPE = /^[a-z0-9][\w!#$&^.+-]*\/[a-z0-9][\w!#$&^.+-]*(?:\s*;.*)?$/i
const ABSOLUTE_URI = /^[a-z][a-z0-9+.-]*:\S+$/i

/** What an ARD entry lacks of what the specification says it must have (4.2, 4.3). */
export function entryProblems(entry: ArdEntry, index: number) {
  const name = typeof entry.identifier === 'string' && entry.identifier ? entry.identifier : `entry ${index + 1}`
  const problems: string[] = []
  if (typeof entry.identifier !== 'string' || !ABSOLUTE_URI.test(entry.identifier)) problems.push(`${name} has no identifier that is an absolute URI`)
  if (typeof entry.type !== 'string' || !MEDIA_TYPE.test(entry.type)) problems.push(`${name} has no media type`)
  if ((entry.url === undefined) === (entry.data === undefined))
    problems.push(`${name} has ${entry.url === undefined ? 'neither url nor data' : 'both url and data'}, where it must have one`)
  return problems
}

/** What is wrong with a catalog's own form, and the addresses it sends a program to. */
export function readCatalog({ kind, url, type, value }: Catalog): { problems: string[]; targets: string[] } {
  if (value === undefined) return { problems: ['it is not JSON'], targets: [] }
  if (kind === 'ard') {
    if (!isRecord(value) || !Array.isArray(value.entries)) return { problems: ['it has no list of entries'], targets: [] }
    const entries = ardEntries(value)
    const problems = entries.flatMap(entryProblems)
    if (entries.length < value.entries.length) problems.push('an entry is not an object')
    if (!value.entries.length) problems.push('it lists nothing')
    // an MCP server's own address may answer nothing but its calls: ai-visibility/mcp asks it; its card is a file
    const isServer = ({ type }: ArdEntry) => typeof type === 'string' && /\bmcp\b/i.test(type) && !/card/i.test(type)
    const targets = entries.flatMap(entry =>
      typeof entry.url === 'string' && !isServer(entry) && URL.canParse(entry.url, url) ? [new URL(entry.url, url).href] : [],
    )
    return { problems, targets }
  }
  const problems = /application\/linkset\+json/.test(type) ? [] : [`it is served as ${type || 'no content type'}, not application/linkset+json`]
  if (!isRecord(value) || !Array.isArray(value.linkset)) return { problems: [...problems, 'it has no linkset'], targets: [] }
  const targets = linksetLinks(value, url)
  if (!targets.length) problems.push('it links nothing')
  // the API itself (`item`, an anchor) may answer only its own calls; its description, docs and status are to be read
  return { problems, targets: targets.filter(({ rel }) => /^service-|^status$/.test(rel)).map(({ href }) => href) }
}

/** Where a site has a catalog for agents (ARD's, or RFC 9727's of its APIs), it is well-formed and what it lists answers. */
export default async function agentCatalog(ctx: Context): Promise<Outcome> {
  const home = await homePage(ctx)
  if (!(home instanceof Response)) return home
  await home.body?.cancel()
  const { catalogs, unread } = await catalogsOf(home.url || (ctx.asset.url as string))
  if (!catalogs.length) {
    const shut = unread[0]
    if (shut) return { state: 'error', ...(shut.reason ? { reason: shut.reason } : {}), evidence: `${shut.url}: ${shut.problem}` }
    return { state: 'na', evidence: 'the site has no catalog for agents (/.well-known/ard.json, ai-catalog.json or api-catalog)' }
  }
  const problems: string[] = []
  const unsure: string[] = []
  let listed = 0
  for (const catalog of catalogs) {
    const path = new URL(catalog.url).pathname
    const { problems: own, targets } = readCatalog(catalog)
    problems.push(...own.map(problem => `${path}: ${problem}`))
    const distinct = [...new Set(targets)].slice(0, MAX_TARGETS)
    listed += distinct.length
    await pool(distinct, CONCURRENCY, async target => {
      const answer = await read(target)
      if (!answered(answer)) unsure.push(`${target} ${answer.problem}`)
      // one that asks for a sign-in or another method is there
      else if (answer.status === 404 || answer.status === 410) problems.push(`${path} lists ${target}, which answers ${answer.status}`)
      else if (answer.status >= 500) unsure.push(`${target} answers ${answer.status}`)
    })
  }
  if (problems.length)
    return {
      state: 'fail',
      evidence: some([...new Set(problems)], 4),
      ...pagesFound(catalogs.filter(({ url }) => problems.some(problem => problem.startsWith(new URL(url).pathname))).map(({ url }) => ({ page: { url } }))),
    }
  if (unsure.length) return { state: 'error', reason: 'unavailable', evidence: `not everything listed could be read: ${some(unsure, 3)}` }
  return {
    state: 'pass',
    evidence: `${catalogs.map(({ url }) => new URL(url).pathname).join(' and ')} ${catalogs.length > 1 ? 'are' : 'is'} well-formed, and the ${listed} addresses listed answer`,
  }
}
