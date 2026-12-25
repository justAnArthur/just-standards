import { type Kind, standing, unlessUnread } from 'just-standards/sdk/links'
import { type Context, type Outcome, select } from 'just-standards/sdk'
import {
  allLocations,
  brandOf,
  describe,
  fold,
  locationPage,
  type Page,
  pathOf,
  type Place,
  some,
  survey,
  unreachable,
  type Survey,
} from 'just-standards/sdk/places'

/** Google Maps, Apple Maps, OpenStreetMap, Mapy.cz, Waze, Bing and HERE, linked or embedded. */
export const MAP =
  /^https?:\/\/((www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|goo\.gl\/maps|maps\.app\.goo\.gl|(www\.)?google\.com\/maps|maps\.apple\.com|(www\.)?openstreetmap\.org|osm\.org|(www\.)?mapy\.(cz|com)|(www\.)?waze\.com|(www\.)?bing\.com\/maps|wego\.here\.com|share\.here\.com)/i

/** The distinct map links and embeds on a page. */
export async function mapsOn(html: string) {
  const links = (await select(html, 'a[href]')).map(link => link.attrs.href ?? '')
  const frames = (await select(html, 'iframe[src], iframe[data-src]')).map(frame => frame.attrs.src ?? frame.attrs['data-src'] ?? '')
  return [...new Set([...links, ...frames].filter(url => MAP.test(url)))]
}

/** Short links (maps.app.goo.gl) don't say where they go: taken as pointing at the place. */
const SHORT = /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i
/** How near (in degrees, about a kilometre) a map's coordinates must be to the place's. */
const NEAR = 0.01

const geoOf = (place: Place) => {
  const geo = [place.node?.geo].flat()[0] as Record<string, unknown> | undefined
  const [lat, lng] = [Number(geo?.latitude), Number(geo?.longitude)]
  return Number.isFinite(lat) && Number.isFinite(lng) && geo ? { lat, lng } : undefined
}

/**
 * Whether a map URL points at the place: coordinates near its geo, or its street (or town and name) in the query. A map of
 * nowhere (`?q=nowhere`, the bare maps home) is no way to the door.
 */
export function pointsAt(url: string, place: Place) {
  if (SHORT.test(url)) return true
  let decoded = url
  try {
    decoded = decodeURIComponent(url.replace(/\+/g, ' '))
  } catch {
    // a malformed escape: read the URL as written
  }
  const geo = geoOf(place)
  // coordinates in any spelling: `@48.68,17.36`, `query=48.68,17.36`, `mlat=48.68&mlon=17.36`, `#map=17/48.68/17.36`
  const numbers = (decoded.match(/-?\d{1,3}\.\d{2,}/g) ?? []).map(Number)
  for (let i = 0; geo && i + 1 < numbers.length; i++) {
    if (Math.abs((numbers[i] as number) - geo.lat) <= NEAR && Math.abs((numbers[i + 1] as number) - geo.lng) <= NEAR) return true
  }
  const text = ` ${fold(decoded)} `
  const street = fold((place.street ?? '').replace(/\d+[\w/]*/g, ' ')).trim()
  if (street && text.includes(` ${street} `)) return true
  const town = fold(place.locality ?? '').trim()
  const name = fold(place.name)
    .split(' ')
    .filter(word => word.length > 3)
  return Boolean(town && text.includes(` ${town} `) && name.some(word => text.includes(` ${word} `)))
}

async function judge(ctx: Context, found: Survey): Promise<Outcome> {
  const brand = brandOf(ctx)
  const locations = allLocations(found, brand)

  // each location's own page; where there are none, the contact page holds them all
  const pages = new Map<string, { page: Page; places: Place[] }>()
  const refused: string[] = []
  /** places whose own page, where the map would be, may be one the host refused */
  const unsure = new Set<Place>()
  const contactShut = found.unreadContact ? [found.unreadContact] : []
  if (locations.length === 0) refused.push(...found.unread)
  for (const place of locations) {
    const own = await locationPage(place, found, brand)
    const shut = own.page ? [] : [...own.refused, ...contactShut]
    refused.push(...shut)
    if (shut.length) unsure.add(place)
    const at = own.page ?? found.contact
    if (!at) continue
    const entry = pages.get(at.final) ?? { page: at, places: [] }
    entry.places.push(place)
    pages.set(at.final, entry)
  }
  if (pages.size === 0 && found.contact) pages.set(found.contact.final, { page: found.contact, places: [] })
  if (pages.size === 0) {
    const none: Outcome = { state: 'fail', evidence: `no location page and no contact page to look for a map on (read ${pathOf(found.home.final)})` }
    return unlessUnread(none, refused, 'missing')
  }

  const findings: { text: string; kind: Kind }[] = []
  let maps = 0
  for (const { page, places } of pages.values()) {
    const found = await mapsOn(page.html)
    maps += found.length
    const needed = Math.max(1, places.length)
    const kind: Kind = places.some(place => unsure.has(place)) ? 'missing' : 'wrong'
    if (found.length < needed) {
      findings.push({
        text: `${pathOf(page.final)} has ${found.length || 'no'} map link${found.length === 1 ? '' : 's'}${places.length > 1 ? ` for ${places.length} locations` : ''}${places.length ? ` (${some(places.map(describe), 3, ', ')})` : ''}`,
        kind,
      })
      continue
    }
    const lost = places.filter(place => !found.some(url => pointsAt(url, place)))
    if (lost.length)
      findings.push({
        text: `${pathOf(page.final)}: no map points at ${some(lost.map(describe), 3, ', ')} (${found.map(url => url.slice(0, 80)).join(', ')})`,
        kind,
      })
  }
  const read = `${pages.size} page${pages.size > 1 ? 's' : ''} for ${locations.length} location${locations.length === 1 ? '' : 's'}`
  if (findings.length) {
    const { named, kind } = standing(findings, refused)
    return unlessUnread({ state: 'fail', evidence: `${some(named, 4)} (${read})` }, refused, kind)
  }
  const met: Outcome = {
    state: 'pass',
    evidence: `every location page links to a map of its location, or embeds one: ${maps} map${maps === 1 ? '' : 's'} (${read})`,
  }
  return unlessUnread(met, refused, 'missing')
}

export default async function mapLink(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await survey(ctx)
  if (!found) return unreachable(ctx)
  return judge(ctx, found)
}
