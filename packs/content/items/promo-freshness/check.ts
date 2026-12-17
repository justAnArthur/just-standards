import { ai, type Context, decode, documentBase, get, type Outcome, pathOf, sameUrl, select, streamed } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { decoded, homePage, some } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'
import { staleClaims, withoutArchives } from './dates.ts'

/** Offer pages read besides the home page: the model reads every page whole, so few. */
const OFFERS = 3
/** Offer pages read in code for dates that have passed, which costs a request each. */
const DATED = 10

/** Words a link to an offer, a campaign or a seasonal page goes by, in the sites' languages; matched on its text and path. */
const OFFER =
  /akci|aktualit|zľav|zlav|promo|offer|ponuk|kampa|deal|\bsale\b|special|discount|kupón|kupon|voucher|black.?friday|cyber.?monday|vianoc|christmas|xmas|velk\S*noc|easter|letn|summer|zimn|winter|jesen|autumn|tilbo|avsl|rabat|angebot/i
/** Not offers: articles dated by nature, archives, and the legal pages. */
const NOT_OFFER = /blog|arch[ií]v|novinky-z|magaz|clan|člán|podmien|terms|privacy|cookie|gdpr/i

/** The home page's links to offer pages on its own host, in document order, at most `most`. */
export async function offerPages(html: string, home: string, most = OFFERS) {
  const host = new URL(home).host
  const base = documentBase(html, home)
  const found: string[] = []
  for (const link of await select(html, 'a[href]')) {
    let url: URL
    try {
      url = new URL(link.attrs.href as string, base)
    } catch {
      continue
    }
    url.hash = ''
    const path = decoded(url.pathname)
    const text = decode(link.text).replace(/\s+/g, ' ')
    if (url.host !== host || sameUrl(url.href, home) || NOT_OFFER.test(path)) continue
    if (!OFFER.test(path) && !OFFER.test(text)) continue
    if (!found.some(seen => sameUrl(seen, url.href))) found.push(url.href)
    if (found.length === most) break
  }
  return found
}

/** An offer page as served, what there is to say when it couldn't be read, or neither when it is gone. */
async function read(url: string): Promise<{ html?: string; unread?: Pick<Outcome, 'reason'> & { why: string } }> {
  try {
    const answer = await get(url)
    if (answer.ok) {
      // a leaflet in a PDF is for a person to read (`manual`)
      if (!/html/i.test(answer.headers.get('content-type') ?? '')) {
        await answer.body?.cancel()
        return {}
      }
      const html = streamed(await answer.text())
      if (await visibleText(html)) return { html }
      return { unread: { reason: 'error', why: 'has no text until its scripts run' } }
    }
    await answer.body?.cancel()
    // a link to a page that is gone shows no offer; whether links work is another item's question
    if (answer.status === 404 || answer.status === 410) return {}
    const refused = refusal(answer)
    return { unread: { reason: refused ? 'refused' : 'unavailable', why: refused ?? `answered ${answer.status}` } }
  } catch (error) {
    return { unread: { reason: 'unavailable', why: `did not respond (${(error as Error).message})` } }
  }
}

/**
 * Dates that have passed are read in code, on the home page and the offer pages it links. When none has, an AI reads the
 * home page and the first of those pages, told today's date: nothing expired is presented as current.
 */
export default async function promoFreshness(ctx: Context, now = new Date()): Promise<Outcome> {
  const { asset } = ctx
  const response = await homePage({ asset })
  if (!(response instanceof Response)) return response
  const home = response.url || (asset.url as string)
  const homeHtml = streamed(await response.text())
  const offers = await offerPages(homeHtml, home, DATED)

  // what a visitor reads, hidden text left out: a past campaign or end date fails without asking the AI
  const stale: string[] = []
  const seen: string[] = []
  const unread: { url: string; reason?: Outcome['reason']; why: string }[] = []
  for (const url of [home, ...offers]) {
    const page = url === home ? { html: homeHtml } : await read(url)
    if (page.unread) unread.push({ url, ...page.unread })
    if (page.html === undefined) continue
    seen.push(url)
    for (const claim of staleClaims(await visibleText(await withoutArchives(page.html)), now)) stale.push(`${pathOf(url)}: ${claim}`)
  }
  if (stale.length) return { state: 'fail', evidence: `${some(stale)} (read ${seen.map(pathOf).join(', ')})` }
  if (unread.length) {
    return {
      state: 'error',
      ...(unread[0]?.reason ? { reason: unread[0].reason } : {}),
      evidence: `no offer read has ended, but not every offer page could be read: ${some(unread.map(({ url, why }) => `${pathOf(url)} ${why}`))}`,
    }
  }

  // the AI reads each page whole: the home page and the first offer pages
  const pages = seen.slice(0, 1 + OFFERS)
  const today = now.toISOString().slice(0, 10)
  const weekday = now.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim().replaceAll('{today}', `${weekday} ${today}`)
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt, pages }, ctx)
  const datesOnly = seen.slice(pages.length)
  const also = datesOnly.length ? `; only for dates: ${datesOnly.map(pathOf).join(', ')}` : ''
  return { ...outcome, evidence: `${outcome.evidence} (read ${pages.map(pathOf).join(', ')}${also})` }
}
