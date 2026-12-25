import { type Kind, standing, unlessUnread } from 'just-standards/sdk/links'
import type { Context, Outcome } from 'just-standards/sdk'
import {
  allLocations,
  brandOf,
  describe,
  hasAddress,
  hasHours,
  indexable,
  locationPage,
  pathOf,
  some,
  survey,
  textOf,
  unreachable,
  type Survey,
} from 'just-standards/sdk/places'

/** A time as a page or JSON-LD writes it, compared without the leading zero and the separator: 08:00, 8.00 and 8:00 are one. */
const clock = (hours: string, minutes: string) => `${Number(hours)}:${minutes}`
const timesIn = (text: string) => new Set([...text.matchAll(/(?<!\d)([01]?\d|2[0-4])[:.]([0-5]\d)(?!\d)/g)].map(m => clock(m[1] as string, m[2] as string)))

/** The opening and closing times a place's JSON-LD gives, from openingHoursSpecification or openingHours text. */
export function jsonLdTimes(node: Record<string, unknown> | undefined) {
  if (!node) return new Set<string>()
  const spec = [node.openingHoursSpecification].flat().filter(Boolean) as Record<string, unknown>[]
  const text = [...spec.flatMap(entry => [entry.opens, entry.closes]), ...[node.openingHours].flat()].filter(Boolean).map(String).join(' ')
  return timesIn(text)
}

async function judge(ctx: Context, found: Survey): Promise<Outcome> {
  const brand = brandOf(ctx)
  const locations = allLocations(found, brand)
  if (locations.length === 0) {
    const none: Outcome = {
      state: 'fail',
      evidence: `no locations known: no LocalBusiness or Place with an address in the JSON-LD of ${some(
        found.read.map(p => pathOf(p.final)),
        4,
        ', ',
      )}, and the business context lists none (a "## Locations" list)`,
    }
    return unlessUnread(none, found.unread, 'missing')
  }

  const findings: { text: string; kind: Kind }[] = []
  const refused: string[] = []
  const owners = new Map<string, string[]>()
  let good = 0
  for (const place of locations) {
    const own = await locationPage(place, found, brand)
    const { broken } = own
    // without a page of its own found, one the host refused may be it
    const shut = own.page ? [] : [...own.refused, ...(found.unreadContact ? [found.unreadContact] : [])]
    refused.push(...shut)
    const kind: Kind = shut.length ? 'missing' : 'wrong'
    // a business with one place: its contact page (or home page) is that place's page
    const page = own.page ?? (locations.length === 1 ? (found.contact ?? found.home) : undefined)
    const note = broken.length ? ` (its url ${broken.join(', ')})` : ''
    if (!page) {
      findings.push({ text: `${describe(place)} has no page of its own${note}`, kind })
      continue
    }
    const path = pathOf(page.final)
    owners.set(path, [...(owners.get(path) ?? []), place.name])
    const text = await textOf(page.html)
    // the hours a visitor reads are the hours the JSON-LD gives search and maps
    const declared = jsonLdTimes(place.node)
    const shown = timesIn(text)
    const missing = [...declared].filter(time => !shown.has(time))
    const lacks = [
      !(await indexable(page)) && 'is noindex',
      place.street ? !hasAddress(text, place) && `doesn't show the address "${place.street}"` : undefined,
      !hasHours(text) ? 'shows no opening hours' : missing.length ? `shows other hours than its JSON-LD (${missing.join(', ')} not on the page)` : undefined,
    ].filter(Boolean)
    if (lacks.length) findings.push({ text: `${describe(place)}: ${path} ${lacks.join(', ')}${note}`, kind })
    else good++
  }
  if (locations.length > 1) {
    for (const [path, names] of owners) {
      if (names.length > 1) findings.unshift({ text: `${names.length} locations share ${path} instead of a page each: ${some(names, 3, ', ')}`, kind: 'wrong' })
    }
  }
  const sources = [found.locations.length && `${found.locations.length} in JSON-LD`, found.listed.length && `${found.listed.length} in the business context`]
  const counted = `${locations.length} location${locations.length > 1 ? 's' : ''}: ${sources.filter(Boolean).join(', ')}`
  if (findings.length) {
    const { named, kind } = standing(findings, refused)
    return unlessUnread({ state: 'fail', evidence: `${some(named, 4)} (${counted})` }, refused, kind)
  }
  return unlessUnread(
    { state: 'pass', evidence: `each of the ${counted} has an indexable page with its address and opening hours (${good} pages)` },
    refused,
    'missing',
  )
}

export default async function locationPages(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await survey(ctx)
  if (!found) return unreachable(ctx)
  return judge(ctx, found)
}
