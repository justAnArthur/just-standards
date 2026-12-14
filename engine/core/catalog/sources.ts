import { stat } from 'node:fs/promises'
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
  /**
   * `saved-page`: read from a copy of the page the owner saved in their own browser (`standards sources --from-file`),
   * because the site answers automated reads with a bot challenge. Absent: fetched by `standards sources`.
   */
  via?: 'saved-page'
  /** When the owner saved that copy (the file's modification time); `checked_at` is when the engine last read it. */
  saved_at?: string
}

/** A source that can't be locked from a saved page: the pack, the URL or the file is not what it should be. */
export class SourceError extends Error {}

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
  /**
   * The source's lock entry came from a saved page of this date: a `blocked` one is kept from it; a `changed` one may
   * differ only by how that page was saved.
   */
  saved_at?: string
}

/** A page's text without its markup. */
const visibleText = async (html: string) => (await readable(html)).replace(/<[^>]+>/g, ' ')

/** A page's text without its markup, whitespace and the bits that change on every load (dates, build ids in scripts). */
async function textOf(html: string) {
  const text = await visibleText(html)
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
        const saved = blocked && before?.via === 'saved-page' ? { saved_at: before.saved_at } : {}
        changes.push({ pack: pack.id, url, title, items, state: blocked ? 'blocked' : 'gone', status: page.status, ...saved })
        if ((update || add) && before) lock[url] = { ...before, items }
        continue
      }
      const state = !before ? 'new' : before.sha256 === page.hash ? 'same' : 'changed'
      const saved = state === 'changed' && before?.via === 'saved-page' ? { saved_at: before.saved_at } : {}
      changes.push({ pack: pack.id, url, title, items, state, ...saved })
      // The items citing a source can change while its text doesn't: keep that list current either way.
      const write = state === 'new' || (update && state === 'changed')
      if (write) lock[url] = { sha256: page.hash, checked_at: new Date().toISOString(), items }
      // a fetch that matches a saved page confirms it: still from that page, read again now
      else if ((update || add) && before && state === 'same' && before.via === 'saved-page')
        lock[url] = { ...before, items, checked_at: new Date().toISOString() }
      else if ((update || add) && before) lock[url] = { ...before, items }
    }
    if (!update && !add) continue
    for (const url of Object.keys(lock)) if (!cited.has(url)) delete lock[url]
    await writeLock(pack.dir, lock)
  }
  return changes
}

async function writeLock(dir: string, lock: Record<string, Locked>) {
  const file = join(dir, LOCK_NAME)
  if (Object.keys(lock).length === 0) {
    if (await Bun.file(file).exists()) await Bun.file(file).delete()
    return
  }
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)))
  await Bun.write(file, `${JSON.stringify(sorted, null, 2)}\n`)
}

/** A URL without its fragment, as the page it names: `https://x.org/a?b=1`. */
const pageOf = (url: string) => {
  const parsed = new URL(url)
  parsed.hash = ''
  return parsed.href
}

/** Every `id` and `name` in the HTML: the anchors a `#fragment` can point at. */
async function anchorsOf(html: string) {
  const anchors = new Set<string>()
  await new HTMLRewriter()
    .on('[id], a[name]', {
      element(element) {
        for (const name of ['id', 'name']) {
          const value = element.getAttribute(name)
          if (value) anchors.add(value)
        }
      },
    })
    .transform(new Response(html))
    .text()
  return anchors
}

/**
 * The URLs a saved page says it is: its canonical link, its `og:url`, and the `saved from url=` mark browsers write into
 * a saved page.
 */
async function claimedUrls(html: string) {
  const urls: string[] = []
  const saved = html.match(/<!--\s*saved from url=\(\d+\)(\S+?)\s*-->/i)
  if (saved) urls.push(saved[1]!)
  await new HTMLRewriter()
    .on('link[rel~="canonical" i][href]', { element: element => void urls.push(element.getAttribute('href')!) })
    .on('meta[property="og:url" i][content]', { element: element => void urls.push(element.getAttribute('content')!) })
    .transform(new Response(html))
    .text()
  return urls
}

/** The ways the parts of an EUR-Lex header are set apart: a dash, as a character or an entity, between spaces. */
const SPACE = String.raw`(?:\s|&nbsp;|&#160;)*`
const DASH = String.raw`${SPACE}(?:—|–|-|&mdash;|&#8212;|&ndash;)${SPACE}`

/**
 * What a page of an EUR-Lex document must show in its text, where the URL names one by CELEX number: the header a
 * consolidated text opens with, `02011L0083 — EN — 27.09.2026`, with the URL's number, language and consolidation date
 * (any date for a URL without one). Not the number anywhere: a document's info page, a search result or its list of
 * versions name it too. Undefined for any other URL.
 */
function documentHeaderOf(url: string) {
  const parsed = new URL(url)
  if (parsed.hostname !== 'eur-lex.europa.eu') return undefined
  const celex = parsed.searchParams.get('uri')?.match(/^CELEX:([0-9A-Z()]+?)(?:-(\d{4})(\d{2})(\d{2}))?$/i)
  if (!celex) return undefined
  const [, number, year, month, day] = celex
  const language = languageOf(url) ?? '[A-Z]{2}'
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // some print 27.9.2026
  const date = year ? String.raw`0?${Number(day)}\.0?${Number(month)}\.${year}` : String.raw`\d{1,2}\.\d{1,2}\.\d{4}`
  return {
    what: `the header ${number} — ${languageOf(url) ?? '<language>'} — ${year ? `${day}.${month}.${year}` : '<date>'} of the document's text`,
    pattern: new RegExp(String.raw`(?<![0-9A-Z])${escape(number!)}${DASH}${language}${DASH}${date}(?![\d])`, 'i'),
  }
}

/** The language a URL asks for, where it names one: EUR-Lex's `/legal-content/EN/…`. */
function languageOf(url: string) {
  const parsed = new URL(url)
  if (parsed.hostname !== 'eur-lex.europa.eu') return undefined
  return parsed.pathname.match(/^\/legal-content\/([A-Z]{2})\//i)?.[1]?.toUpperCase()
}

/** The `lang` of the document's `<html>`, if it has one. */
async function htmlLangOf(html: string) {
  let lang: string | undefined
  await new HTMLRewriter()
    .on('html[lang]', { element: element => void (lang ??= element.getAttribute('lang') ?? undefined) })
    .transform(new Response(html))
    .text()
  return lang
}

/**
 * Why a file is not a plain HTML save of a page, if it isn't: an MHTML archive (MIME headers before the page) or a
 * "Webpage, Complete" save, whose page the browser rewrote from what it showed and whose images and scripts it points
 * at a `<name>_files/` folder.
 */
function notPlainSave(html: string) {
  if (/^\s*(?:MIME-Version|From|Subject|Date|Snapshot-Content-Location|Content-Type):/i.test(html.slice(0, 2000))) return 'it is an MHTML archive'
  if (/(?:src|href)\s*=\s*["']?[^"'\s>]*_files\//i.test(html)) return 'it is a "Webpage, Complete" save (it points at a _files/ folder)'
  return undefined
}

export interface SavedPageOptions {
  /** The pack whose item cites the URL. */
  pack: string
  /** The cited URL, exactly as the item cites it, with its #fragment. */
  url: string
  /** The page as the owner saved it from their own browser (HTML). */
  file: string
  /** Replace an entry whose hash differs (after a person re-read the page); otherwise such an entry stays. */
  update?: boolean
}

/**
 * Locks a cited source from a copy of its page the owner saved in their own browser, for a site that answers
 * `standards sources` with a bot challenge (EUR-Lex): the hash is computed from the file exactly as from a fetched page,
 * and the entry says it came from a saved page and when. Fails closed: the URL must be cited by an item of the pack, and
 * the file must be a plain HTML save of that page: every canonical, og:url or saved-from URL it carries names that page
 * (and it carries one, or, on EUR-Lex, its text opens with the document's header: CELEX number, language, date), its
 * `<html lang>` is the language the URL asks for, it holds the cited #fragment and its date is not in the future.
 */
export async function lockSavedPage(ws: Workspace, { pack: id, url, file, update = false }: SavedPageOptions): Promise<SourceChange> {
  const pack = ws.packs.get(id)
  if (!pack) throw new SourceError(`no pack ${id}`)
  const cited = sourcesOf(pack.entries)
  const source = cited.get(url)
  if (!source) {
    const page = URL.canParse(url) ? pageOf(url) : url
    const near = [...cited.keys()].filter(other => pageOf(other) === page)
    const hint = near.length ? `; it cites ${near.join(', ')}` : ''
    throw new SourceError(`no item of pack ${id} cites ${url}${hint}: a saved page locks only a cited source, exactly as cited`)
  }
  const saved = Bun.file(file)
  if (!(await saved.exists())) throw new SourceError(`no file ${file}`)
  const html = await saved.text()
  const page = pageOf(url)
  const refuse = (why: string) => new SourceError(`${file} is not the page ${page}: ${why}`)

  const notPlain = notPlainSave(html)
  if (notPlain) throw refuse(`${notPlain}. Save it from your browser as "Webpage, HTML Only".`)
  // Every URL the file says it is must be the cited page; a page that names another is another page.
  const claimed = await claimedUrls(html)
  const other = claimed.filter(claim => !URL.canParse(claim, url) || pageOf(new URL(claim, url).href) !== page)
  if (other.length) throw refuse(`it says it is ${other.join(', ')}. Open the cited URL in your browser and save that page.`)
  const header = documentHeaderOf(url)
  if (header && !header.pattern.test(await visibleText(html))) {
    throw refuse(
      `its text lacks ${header.what} (an info page, a search result or another version names the document too). Open the cited URL and save that page.`,
    )
  }
  if (!header && !claimed.length) throw refuse('it names no URL (no canonical, og:url or saved-from mark), so nothing shows it is that page')
  const language = languageOf(url)
  const lang = await htmlLangOf(html)
  if (language && lang && lang.split('-')[0]!.toUpperCase() !== language) throw refuse(`it is in ${lang}, and the URL cites the ${language} text`)
  const fragment = new URL(url).hash.slice(1)
  if (fragment && !(await anchorsOf(html)).has(decodeURIComponent(fragment))) {
    throw new SourceError(`${file} has no #${decodeURIComponent(fragment)}, the part ${url} cites: save the whole page, not a part of it`)
  }
  const mtime = (await stat(file)).mtime
  // a minute's leeway for a clock a little ahead
  if (mtime.getTime() > Date.now() + 60_000)
    throw new SourceError(`${file} is dated ${mtime.toISOString()}, in the future: it can't be when the page was saved`)

  const hash = sha256(await textOf(html))
  const savedAt = mtime.toISOString()
  const lock = await lockOf(pack.dir)
  const before = lock[url]
  const state = !before ? 'new' : before.sha256 === hash ? 'same' : 'changed'
  const change: SourceChange = { pack: pack.id, url, title: source.title, items: source.items, state, saved_at: savedAt }
  // as with --add: a changed source waits for a person to re-read it (--update); the lock keeps what it had
  if (state === 'same' || (state === 'changed' && !update)) lock[url] = { ...before!, items: source.items }
  else {
    lock[url] = { sha256: hash, checked_at: new Date().toISOString(), items: source.items, via: 'saved-page', saved_at: savedAt }
  }
  await writeLock(pack.dir, lock)
  return change
}
