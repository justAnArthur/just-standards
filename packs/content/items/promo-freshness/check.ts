import { readPages, unlessUnread } from 'just-standards/sdk/links'
import { ai, type Context, decode, type Outcome, pathOf, sameUrl, select, streamed } from 'just-standards/sdk'
import { decoded, homePage, short, some } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'

/** Offer pages read besides the home page: the model reads every page whole, so few. */
const OFFERS = 3

/** Words a link to an offer, a campaign or a seasonal page goes by, in the sites' languages; matched on its text and path. */
const OFFER =
  /akci|aktualit|zľav|zlav|promo|offer|ponuk|kampa|deal|\bsale\b|special|discount|kupón|kupon|voucher|black.?friday|cyber.?monday|vianoc|christmas|xmas|velk\S*noc|easter|letn|summer|zimn|winter|jesen|autumn|tilbo|avsl|rabat|angebot/i
/** Not offers: articles dated by nature, and the legal pages. */
const NOT_OFFER = /blog|novinky-z|magaz|clan|člán|podmien|terms|privacy|cookie|gdpr/i

/** The home page's links to offer pages on its own host, in document order, at most `OFFERS`. */
export async function offerPages(html: string, home: string) {
  const host = new URL(home).host
  const found: string[] = []
  for (const link of await select(html, 'a[href]')) {
    let url: URL
    try {
      url = new URL(link.attrs.href as string, home)
    } catch {
      continue
    }
    url.hash = ''
    const path = decoded(url.pathname)
    const text = decode(link.text).replace(/\s+/g, ' ')
    if (url.host !== host || sameUrl(url.href, home) || NOT_OFFER.test(path)) continue
    if (!OFFER.test(path) && !OFFER.test(text)) continue
    if (!found.some(seen => sameUrl(seen, url.href))) found.push(url.href)
    if (found.length === OFFERS) break
  }
  return found
}

/**
 * Campaigns tied to a day of the year, named with their year: "Black Friday 2025", "Vianoce 2025", "Ostern 2024". A
 * generic "Sale 2025" or "Výpredaj 2025" is left to the judge: it is as often a clearance of last year's models, which
 * runs now, as a campaign that ended.
 */
const CAMPAIGN =
  /\b(black.?friday|cyber.?monday|christmas|xmas|vianoc\w*|weihnacht\w*|easter|velk\w*noc\w*|ostern|valentin\w*|halloween|silvester|mikul\w*)\s*[-–:]?\s*(20\d\d)\b/gi
/** An end date said in words: "valid until 31. 8. 2025", "platí do 31.08.2025", "gültig bis 2025-08-31", "ends 31/08/2025". */
const UNTIL =
  /\b(until|till|valid (?:until|through|to)|ends?|ending|expires?|platí do|platnosť do|len do|iba do|gültig bis|endet am)\s*:?\s*(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d\d)|\b(until|till|valid (?:until|through|to)|ends?|expires?|gültig bis|platí do)\s*:?\s*(20\d\d)-(\d{2})-(\d{2})|\b(until|till|valid (?:until|through|to)|ends?|expires?)\s*:?\s*(\d{1,2})\/(\d{1,2})\/(20\d\d)/gi

/**
 * Offers that are over, stated in so many words: a campaign named with a past year, or an end date that has passed.
 * Read in code, before any AI, so text written for the judge can't talk them away.
 */
export function staleClaims(text: string, now: Date) {
  const year = now.getUTCFullYear()
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const found: string[] = []
  for (const match of text.matchAll(CAMPAIGN)) {
    if (Number(match[2]) < year) found.push(`"${short(match[0].trim())}" is a ${match[2]} campaign shown in ${year}`)
  }
  for (const match of text.matchAll(UNTIL)) {
    const [day, month, y] = match[2] ? [match[2], match[3], match[4]] : match[6] ? [match[8], match[7], match[6]] : [match[10], match[11], match[12]]
    const end = Date.UTC(Number(y), Number(month) - 1, Number(day))
    if (Number.isFinite(end) && Number(month) >= 1 && Number(month) <= 12 && end < today)
      found.push(`"${short(match[0].trim())}" ended on ${new Date(end).toISOString().slice(0, 10)}`)
  }
  return [...new Set(found)]
}

/** An AI reads the home page and the offer pages it links, told today's date: nothing expired is presented as current. */
export default async function promoFreshness(ctx: Context, now = new Date()): Promise<Outcome> {
  const { asset } = ctx
  const response = await homePage({ asset })
  if (!(response instanceof Response)) return response
  const home = response.url || (asset.url as string)
  const homeHtml = streamed(await response.text())
  const offers = await readPages(await offerPages(homeHtml, home))
  const read = [{ url: home, html: homeHtml }, ...offers.pages]
  const pages = read.map(page => page.url)

  // what a visitor reads, hidden text left out: a past campaign or end date fails without asking the AI
  const stale: string[] = []
  for (const { url, html } of read) for (const claim of staleClaims(await visibleText(html), now)) stale.push(`${pathOf(url)}: ${claim}`)
  if (stale.length) return { state: 'fail', evidence: `${some(stale)} (read ${pages.map(pathOf).join(', ')})` }

  // an offer on a page the checker wasn't given may have expired
  if (offers.refused.length) return unlessUnread({ state: 'na', evidence: `read ${pages.map(pathOf).join(', ')}` }, offers.refused, 'missing')

  const today = now.toISOString().slice(0, 10)
  const weekday = now.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim().replaceAll('{today}', `${weekday} ${today}`)
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt, pages }, ctx)
  return { ...outcome, evidence: `${outcome.evidence} (read ${pages.map(pathOf).join(', ')})` }
}
