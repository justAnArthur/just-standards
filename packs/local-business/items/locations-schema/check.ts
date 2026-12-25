import { type Kind, standing, unlessUnread } from 'just-standards/sdk/links'
import type { Context, Outcome } from 'just-standards/sdk'
import {
  brandOf,
  describe,
  digits,
  hasAddress,
  type Node,
  page,
  pathOf,
  type Place,
  samePlace,
  some,
  survey,
  textOf,
  typesOf,
  unreachable,
  type Survey,
} from 'just-standards/sdk/places'

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '')
const numeric = (value: unknown) => text(value) !== '' && Number.isFinite(Number(text(value)))

const DAY = '(Mo|Tu|We|Th|Fr|Sa|Su)'
const HHMM = '([01]\\d|2[0-4]):[0-5]\\d'
/** schema.org's openingHours text: `Mo-Fr 08:00-18:00`, `Sa 09:00-12:00`, `Mo,We 10:00-14:00`, `Mo-Su`. */
const OPENING_HOURS = new RegExp(`^${DAY}(-${DAY})?(,${DAY}(-${DAY})?)*( ${HHMM}-${HHMM})?$`)
const TIME = new RegExp(`^${HHMM}(:[0-5]\\d)?$`)
const WEEKDAY = /^(https?:\/\/schema\.org\/)?(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|PublicHolidays)$/

/** Why the opening hours can't be read as hours, or undefined when they can. */
function hoursProblem(node: Node) {
  const spec = [node.openingHoursSpecification].flat().filter(Boolean) as Node[]
  const text = [node.openingHours].flat().filter(Boolean)
  if (spec.length === 0 && text.length === 0) return 'openingHoursSpecification'
  for (const entry of spec) {
    const days = [entry.dayOfWeek].flat().filter(Boolean)
    if (days.length === 0 || !days.every(day => WEEKDAY.test(String(day)))) return `openingHoursSpecification.dayOfWeek ("${days.join(', ')}")`
    if (!TIME.test(String(entry.opens ?? '')) || !TIME.test(String(entry.closes ?? '')))
      return `openingHoursSpecification opens/closes as HH:MM ("${entry.opens ?? ''}"–"${entry.closes ?? ''}")`
  }
  for (const line of text) if (!OPENING_HOURS.test(String(line).trim())) return `openingHours in schema.org's form ("${line}" is not like "Mo-Fr 08:00-18:00")`
}

/** What a LocalBusiness node lacks of what maps and search read, or holds as filler: name, a full PostalAddress, phone, geo, hours, url. */
export function missingOf(node: Node) {
  const missing: string[] = []
  if (!text(node.name)) missing.push('name')
  const address = Array.isArray(node.address) ? node.address[0] : node.address
  if (!address) missing.push('address')
  else if (typeof address === 'string') missing.push('a PostalAddress (address is plain text)')
  else {
    const postal = address as Node
    const country = postal.addressCountry
    const fields = {
      streetAddress: text(postal.streetAddress),
      postalCode: text(postal.postalCode),
      addressLocality: text(postal.addressLocality),
      addressCountry: typeof country === 'object' && country ? text((country as Node).name) : text(country),
    }
    const empty = Object.entries(fields).filter(([, value]) => !value)
    if (empty.length) missing.push(`address.${empty.map(([key]) => key).join('/')}`)
    else {
      // filler that fills the field: a street of "1", a postcode of letters, a town of one letter
      if ((fields.streetAddress.match(/\p{L}/gu) ?? []).length < 3) missing.push(`a real address.streetAddress ("${fields.streetAddress}")`)
      if (!/\d/.test(fields.postalCode) && !/^[A-Z]{1,2}\d/i.test(fields.postalCode)) missing.push(`a real address.postalCode ("${fields.postalCode}")`)
      if ((fields.addressLocality.match(/\p{L}/gu) ?? []).length < 2) missing.push(`a real address.addressLocality ("${fields.addressLocality}")`)
    }
  }
  const phone = text(Array.isArray(node.telephone) ? node.telephone[0] : node.telephone)
  if (!phone) missing.push('telephone')
  else if (!/^[+\d\s()./-]+$/.test(phone) || digits(phone).length < 6) missing.push(`a real telephone ("${phone}")`)
  const geo = (Array.isArray(node.geo) ? node.geo[0] : node.geo) as Node | undefined
  const [lat, lng] = geo && typeof geo === 'object' ? [geo.latitude, geo.longitude] : [node.latitude, node.longitude]
  if (!numeric(lat) || !numeric(lng)) missing.push('geo')
  else if (Math.abs(Number(lat)) > 90 || Math.abs(Number(lng)) > 180 || (Number(lat) === 0 && Number(lng) === 0))
    missing.push(`real geo coordinates (${lat}, ${lng})`)
  const hours = hoursProblem(node)
  if (hours) missing.push(hours)
  if (!text(node.url)) missing.push('url')
  return missing
}

async function judge(ctx: Context, found: Survey): Promise<Outcome> {
  const brand = brandOf(ctx)
  const read = `read ${some(
    found.read.map(p => pathOf(p.final)),
    6,
    ', ',
  )}`
  const broken = found.invalid.length ? `; JSON-LD that doesn't parse on ${found.invalid.join(', ')}` : ''

  // one entry per business, though home and its own page may both carry it
  const businesses: Place[] = []
  for (const place of found.businesses) if (!businesses.some(other => other.name === place.name && samePlace(other, place, brand))) businesses.push(place)

  if (businesses.length === 0) {
    const places = found.locations.filter(place => typesOf(place.node ?? {}).includes('Place'))
    const near = places.length
      ? `; ${places.length} schema.org Place node${places.length > 1 ? 's' : ''} with an address (${some(places.map(describe), 3, ', ')}) on ${[...new Set(places.map(p => p.source))].join(', ')}: make each a LocalBusiness subtype such as AutoRental`
      : ''
    const none: Outcome = { state: 'fail', evidence: `no LocalBusiness JSON-LD (AutoRental or another subtype)${near}${broken} (${read})` }
    return unlessUnread(none, found.unread, 'missing')
  }

  const findings: { text: string; kind: Kind }[] = []
  const refused = [...found.unread]
  for (const place of businesses) {
    const missing = missingOf(place.node as Node)
    if (missing.length) findings.push({ text: `${describe(place)} on ${place.source} lacks ${missing.join(', ')}`, kind: 'wrong' })
  }
  const urls = [...new Set(businesses.map(place => place.url).filter((url): url is string => Boolean(url)))]
  for (const answer of await Promise.all(urls.map(page))) {
    if (answer.refused) refused.push(`${pathOf(answer.url)} was refused`)
    else if (answer.status !== 200) findings.push({ text: `its url ${answer.url} answers ${answer.status || 'nothing'}`, kind: 'wrong' })
  }
  // the address in the markup is one a visitor reads: on the page that carries the node, or on the location's own page
  for (const place of businesses) {
    if (!place.street) continue
    const own = place.url ? await page(place.url) : undefined
    const shown = [found.read.find(p => pathOf(p.final) === place.source), own]
    const texts = await Promise.all(shown.flatMap(p => (p?.html ? [textOf(p.html)] : [])))
    if (!texts.some(text => hasAddress(text, place)))
      findings.push({
        text: `${describe(place)}: its street isn't written on ${place.source}${place.url ? ` nor on ${pathOf(place.url)}` : ''}`,
        kind: own?.refused ? 'missing' : 'wrong',
      })
  }
  const unlisted = found.listed.filter(place => !businesses.some(other => samePlace(place, other, brand)))
  if (unlisted.length) {
    const text = `${unlisted.length} of the ${found.listed.length} locations in the business context have no LocalBusiness: ${some(unlisted.map(describe), 4, ', ')}`
    findings.push({ text, kind: 'missing' })
  }

  const count = `${businesses.length} LocalBusiness node${businesses.length > 1 ? 's' : ''} (${some([...new Set(businesses.map(p => typesOf(p.node ?? {})[0]))], 3, ', ')})`
  if (findings.length) {
    const { named, kind } = standing(findings, refused)
    return unlessUnread({ state: 'fail', evidence: `${some(named, 4)}${broken} (${count}; ${read})` }, refused, kind)
  }
  const met: Outcome = {
    state: 'pass',
    evidence: `${count}, each with a name, a full PostalAddress written on its page, a telephone, geo, opening hours in schema.org's form and a url that answers${broken} (${read})`,
  }
  return unlessUnread(met, refused, 'missing')
}

export default async function locationsSchema(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await survey(ctx)
  if (!found) return unreachable(ctx)
  return judge(ctx, found)
}
