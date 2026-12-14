import { join } from 'node:path'
import { get, readable } from '../checks/index.ts'
import type { LoadedItem, Workspace } from '../workspace/index.ts'

/**
 * What `standards sources` last read of each source URL a pack cites: its text's hash and when. One per pack, in the
 * pack's folder, committed with it: a session that changes one pack's sources touches only that pack's lock, so
 * parallel sessions on different packs never conflict over it (packs/README.md).
 */
export const LOCK_NAME = 'sources.lock.json'

export interface Locked {
  sha256: string
  checked_at: string
  /** The pack's items that follow it. */
  items: string[]
}

export interface SourceChange {
  /** The pack whose lock it is in. */
  pack: string
  url: string
  title: string
  items: string[]
  /**
   * `new`: not in the lock yet; `changed`: its text differs; `blocked`: a firewall answered (202, 403, 429, 503) and the
   * lock keeps what it had; `gone`: any other answer than 200; `same`.
   */
  state: 'new' | 'changed' | 'blocked' | 'gone' | 'same'
  status?: number
}

/** A page's text without its markup, whitespace and the bits that change on every load (dates, build ids in scripts). */
async function textOf(html: string) {
  const text = (await readable(html)).replace(/<[^>]+>/g, ' ')
  // Long digit runs are request ids and timestamps some pages print on every load (support.google.com does).
  return text
    .replace(/\d{6,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/**
 * Every URL an item's basis cites: its sources and their practice's references, or a practice's references (watched too:
 * a changed page may change the practice).
 */
export function citedBy(item: Pick<LoadedItem, 'basis' | 'sources'>) {
  if (!item.basis) return item.sources
  return item.basis.kind === 'source' ? [...item.basis.sources, ...(item.basis.practice?.references ?? [])] : (item.basis.references ?? [])
}

/** Every source a pack's items cite, with the items citing it. */
export function sourcesOf(entries: LoadedItem[]) {
  const sources = new Map<string, { title: string; items: string[] }>()
  for (const item of entries) {
    for (const source of citedBy(item)) {
      const entry = sources.get(source.url) ?? { title: source.title, items: [] }
      entry.items.push(item.key)
      sources.set(source.url, entry)
    }
  }
  return sources
}

/** A pack's lock, or an empty one. */
export async function lockOf(dir: string): Promise<Record<string, Locked>> {
  const file = Bun.file(join(dir, LOCK_NAME))
  return (await file.exists()) ? await file.json() : {}
}

export interface SourcesOptions {
  /** Write every source's hash, accepting changed ones: after a person re-read them. */
  update?: boolean
  /** Write only the sources not in the lock yet, and every entry's items; changed ones stay as they were locked. */
  add?: boolean
  /** Only these packs (by id); default every loaded pack. */
  packs?: string[]
}

/**
 * Reads every cited source and compares its text with its pack's lock: a changed source means its items may need to
 * follow it. With `update` or `add`, writes the packs' locks.
 */
export async function checkSources(ws: Workspace, { update = false, add = false, packs }: SourcesOptions = {}) {
  const unknown = packs?.filter(id => !ws.packs.has(id)) ?? []
  if (unknown.length) throw new Error(`no pack ${unknown.join(', ')}`)
  const changes: SourceChange[] = []
  // Sources that differ only by #anchor are one page: read it once, also across packs, which spares sites (EUR-Lex)
  // that answer bursts with a challenge.
  const pages = new Map<string, Promise<{ status: number; hash?: string }>>()
  const read = (page: string) => {
    let pending = pages.get(page)
    if (!pending) {
      pending = get(page).then(
        async response => {
          // 200 only: a 202 is a bot challenge (EUR-Lex's WAF answers one with an empty body), not the page
          if (response.status !== 200) {
            await response.body?.cancel()
            return { status: response.status }
          }
          return { status: 200, hash: sha256(await textOf(await response.text())) }
        },
        () => ({ status: 0 }),
      )
      pages.set(page, pending)
    }
    return pending
  }
  for (const pack of ws.packs.values()) {
    if (packs && !packs.includes(pack.id)) continue
    const lock = await lockOf(pack.dir)
    const cited = sourcesOf(pack.entries)
    for (const [url, { title, items }] of cited) {
      const page = await read(url.replace(/#.*$/, ''))
      const before = lock[url]
      if (!page.hash) {
        const blocked = [202, 403, 429, 503].includes(page.status)
        changes.push({ pack: pack.id, url, title, items, state: blocked ? 'blocked' : 'gone', status: page.status })
        if ((update || add) && before) lock[url] = { ...before, items }
        continue
      }
      const state = !before ? 'new' : before.sha256 === page.hash ? 'same' : 'changed'
      changes.push({ pack: pack.id, url, title, items, state })
      // The items citing a source can change while its text doesn't: keep that list current either way.
      const write = state === 'new' || (update && state === 'changed')
      if (write) lock[url] = { sha256: page.hash, checked_at: new Date().toISOString(), items }
      else if ((update || add) && before) lock[url] = { ...before, items }
    }
    if (!update && !add) continue
    for (const url of Object.keys(lock)) if (!cited.has(url)) delete lock[url]
    const file = join(pack.dir, LOCK_NAME)
    if (Object.keys(lock).length === 0) {
      if (await Bun.file(file).exists()) await Bun.file(file).delete()
      continue
    }
    const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)))
    await Bun.write(file, `${JSON.stringify(sorted, null, 2)}\n`)
  }
  return changes
}
