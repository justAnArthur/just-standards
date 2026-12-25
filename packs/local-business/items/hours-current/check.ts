import type { Context, Outcome } from 'just-standards/sdk'
import { askAbout, hostOf, pathOf } from 'just-standards/sdk/links'
import { allLocations, brandOf, jsonLd, locationPage, page, survey, textOf, unreachable, locationVerdict } from 'just-standards/sdk/places'

/** Links that announce hours: opening hours, holidays, Christmas, Easter, summer or winter hours. */
export const NOTICE =
  /otv[aá]rac\S* hodin|otv[aá]racie|sviat|vianoc|velk\S* noc|veľk\S* noc|nov\S* rok|silvest|leto|letn|zimn|opening hours|holiday|christmas|easter|new year|summer hours|winter hours|öffnungszeit|feiertag|weihnacht|opnunartí|jól|páskir|hodiny|hours/
const MAX_LOCATION_PAGES = 3
const MAX_NOTICES = 2

/** A line that announces changed hours: a holiday, a closure, special hours. */
const CHANGED =
  /sviat|vianoc|veľk\S* noc|velk\S* noc|silvest|nov\S* rok|zatvoren|zatvárame|mimoriadn|holiday|christmas|easter|new year|closed|special hours|feiertag|weihnacht|geschlossen|jól|páskir|stongt|lukket/i
/** Dates with a year: 24.12.2024, 24. 12. 2024, 2024-12-24. */
const DATE = /\b(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d{2})\b|\b(20\d{2})-(\d{2})-(\d{2})\b/g

const iso = (m: RegExpMatchArray) => (m[3] ? `${m[3]}-${(m[2] as string).padStart(2, '0')}-${(m[1] as string).padStart(2, '0')}` : `${m[4]}-${m[5]}-${m[6]}`)

/**
 * Notices of changed hours whose every date is past: a Christmas closure still up in March. Read from the visible text and
 * from `specialOpeningHoursSpecification` with a `validThrough` before today.
 */
export async function staleNotices(html: string, today: string) {
  const stale: string[] = []
  for (const line of (await textOf(html)).split('\n')) {
    if (!CHANGED.test(line)) continue
    const dates = [...line.matchAll(DATE)].map(iso)
    if (dates.length && dates.every(date => date < today)) stale.push(`"${line.trim().slice(0, 90)}"`)
  }
  for (const node of (await jsonLd(html)).nodes) {
    for (const special of [node.specialOpeningHoursSpecification].flat().filter(Boolean) as Record<string, unknown>[]) {
      const through = String(special.validThrough ?? '').slice(0, 10)
      if (/^\d{4}-\d{2}-\d{2}$/.test(through) && through < today) stale.push(`specialOpeningHoursSpecification valid through ${through}`)
    }
  }
  return stale
}

/** The home page, the contact page, a few location pages, and the notices about hours the home page links. */
export async function pagesFor(ctx: Context, refused: string[] = []) {
  const found = await survey(ctx)
  if (!found) return undefined
  const brand = brandOf(ctx)
  if (found.unreadContact) refused.push(found.unreadContact)
  const urls = [found.home.final, ...(found.contact ? [found.contact.final] : [])]
  for (const place of allLocations(found, brand)) {
    if (urls.length >= 2 + MAX_LOCATION_PAGES) break
    const own = await locationPage(place, found, brand)
    refused.push(...own.refused)
    // a page found in place of a refused one is not judged for this location
    if (!own.refused.length && own.page && !urls.includes(own.page.final)) urls.push(own.page.final)
  }
  const host = hostOf(found.home.final)
  const notices = found.links.filter(link => hostOf(link.href) === host && (NOTICE.test(link.text) || NOTICE.test(pathOf(link.href))))
  for (const link of notices) {
    if (urls.length >= 2 + MAX_LOCATION_PAGES + MAX_NOTICES) break
    if (!urls.includes(link.href)) urls.push(link.href)
  }
  return urls
}

/** Dated notices that ended fail at once; the rest an AI reads with today's date. */
export default async function hoursCurrent(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const refused: string[] = []
  const pages = await pagesFor(ctx, refused)
  if (!pages) return unreachable(ctx)
  const today = new Date().toISOString().slice(0, 10)
  const stale: string[] = []
  for (const url of pages) {
    const read = await page(url)
    if (read.refused) refused.push(`${pathOf(url)} was refused`)
    if (read.html) for (const notice of await staleNotices(read.html, today)) stale.push(`${pathOf(read.final)}: ${notice}`)
  }
  const found = await survey(ctx)
  if (!found) return unreachable(ctx)
  const gate = locationVerdict(
    found,
    stale,
    refused,
    named => ({ state: 'fail', evidence: `notices of changed hours whose dates have passed (today is ${today}): ${named.slice(0, 4).join('; ')}` }),
    { state: 'pass', evidence: `read ${pages.map(pathOf).join(', ')}` },
  )
  if (gate.state !== 'pass') return gate
  return askAbout(ctx, pages, `Today is ${today}.`)
}
