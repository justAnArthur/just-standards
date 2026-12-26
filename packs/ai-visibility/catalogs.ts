// The files that tell programs what a site offers them: ARD's catalog (agenticresourcediscovery.org) and the API catalog
// (RFC 9727). Read by agent-catalog, which judges them, and by openapi and mcp, which follow them.
import { resolve } from 'just-standards/sdk'
import { answered, isRecord, json, read, type Unanswered } from './read.ts'

export const ARD_PATHS = ['/.well-known/ard.json', '/.well-known/ai-catalog.json']
export const API_CATALOG_PATH = '/.well-known/api-catalog'

export interface Catalog {
  kind: 'ard' | 'api-catalog'
  url: string
  type: string
  /** undefined when the file isn't JSON */
  value: unknown
}

/** At the origin's root, as RFC 8615 has it: not under an asset's own path. */
const wellKnown = (path: string, site: string) => resolve(path, new URL(site).origin)

/**
 * The catalogs the site has. A 200 that is a web page is a router answering any path, not a catalog. `unread`: those the
 * host didn't let the checker see.
 */
export async function catalogsOf(site: string): Promise<{ catalogs: Catalog[]; unread: Unanswered[] }> {
  const paths = [...ARD_PATHS.map(path => ({ path, kind: 'ard' as const })), { path: API_CATALOG_PATH, kind: 'api-catalog' as const }]
  const found: Catalog[] = []
  const unread: Unanswered[] = []
  for (const { path, kind } of paths) {
    const answer = await read(wellKnown(path, site))
    if (!answered(answer)) unread.push(answer)
    else if (answer.status === 200 && !/html/.test(answer.type) && !/^\s*</.test(answer.body))
      found.push({ kind, url: answer.url, type: answer.type, value: json(answer.body) })
  }
  if (!found.length) return { catalogs: [], unread }
  // a host may answer 200 with the same words for any address
  const missing = await read(wellKnown(`/.well-known/standards-check-${crypto.randomUUID().slice(0, 8)}`, site))
  // such a host may repeat the address in its answer, so only what has a catalog's own list counts there
  const always = answered(missing) && missing.status === 200
  const isCatalog = ({ value }: Catalog) => isRecord(value) && (Array.isArray(value.entries) || Array.isArray(value.linkset))
  return { catalogs: always ? found.filter(isCatalog) : found, unread }
}

export interface ArdEntry {
  identifier?: unknown
  type?: unknown
  url?: unknown
  data?: unknown
}

/** A catalog's entries. The older ai-catalog.json calls an entry's type `mediaType`. */
export const ardEntries = (value: unknown): ArdEntry[] =>
  isRecord(value) && Array.isArray(value.entries) ? value.entries.filter(isRecord).map(entry => ({ ...entry, type: entry.type ?? entry.mediaType })) : []

/** The links of an API catalog: each relation of each linkset member, resolved against the catalog. */
export function linksetLinks(value: unknown, base: string) {
  const links: { rel: string; href: string }[] = []
  if (!isRecord(value) || !Array.isArray(value.linkset)) return links
  for (const member of value.linkset.filter(isRecord)) {
    for (const [rel, targets] of Object.entries(member)) {
      if (!Array.isArray(targets)) continue
      for (const target of targets) {
        if (isRecord(target) && typeof target.href === 'string' && URL.canParse(target.href, base)) links.push({ rel, href: new URL(target.href, base).href })
      }
    }
  }
  return links
}
