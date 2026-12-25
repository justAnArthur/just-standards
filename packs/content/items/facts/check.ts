import type { Context, Outcome } from 'just-standards/sdk'
import { askAbout, jsonLdSection } from 'just-standards/sdk/pages'
import {
  brandOf,
  fold,
  hasAddress,
  isLocalBusiness,
  jsonLd,
  locationPage,
  pathOf,
  phonesIn,
  samePhone,
  some,
  survey,
  type Survey,
  typesOf,
  unreachable,
  locationVerdict,
  type Place,
} from 'just-standards/sdk/places'
import { visibleText } from 'just-standards/sdk/text'

const ORGANIZATIONS = /^(Organization|Corporation|LocalBusiness)$/

/**
 * What a visitor reads of the pages where a business states its facts: home, contact, each location's page. Hidden text
 * doesn't count. `unknown` lists the refused pages; a location is known when none of them could state its facts.
 */
async function stated(found: Survey, ctx: Context) {
  const brand = brandOf(ctx)
  const pages = [found.home, ...(found.contact ? [found.contact] : [])]
  const unknown = found.unreadContact ? [found.unreadContact] : []
  const known = new Set<Place>()
  for (const place of found.locations) {
    const own = await locationPage(place, found, brand)
    unknown.push(...own.refused)
    // any location's address may be stated on the contact page
    if (!own.refused.length && !found.unreadContact) known.add(place)
    if (own.page && !pages.some(other => other.final === own.page?.final)) pages.push(own.page)
  }
  const text = (await Promise.all(pages.map(page => visibleText(page.html)))).join('\n')
  // what belongs to no one location may be stated on any page
  return { text, unknown, known, allRead: unknown.length === 0 && found.unread.length === 0 }
}

/**
 * Where the JSON-LD and the visible text disagree: the business's name, phone and addresses from Organization and
 * LocalBusiness nodes on the home and contact pages must be written in the text a visitor reads (not in a hidden element).
 */
export async function napProblems(found: Survey, ctx: Context) {
  const names = new Set<string>()
  // a location's own phone first, so it is judged by what is known of that location
  const phones: { phone: string; whose: string; place?: Place }[] = found.locations.flatMap(place =>
    place.telephone ? [{ phone: place.telephone, whose: place.name, place }] : [],
  )
  for (const source of [found.home, found.contact]) {
    if (!source) continue
    for (const node of (await jsonLd(source.html)).nodes) {
      const own = isLocalBusiness(node) || typesOf(node).some(type => ORGANIZATIONS.test(type))
      if (own && typeof node.name === 'string' && node.name.trim()) names.add(node.name.trim())
      if (own && typeof node.telephone === 'string' && node.telephone.trim())
        phones.push({ phone: node.telephone, whose: node.name ? String(node.name).trim() : 'the business' })
    }
  }
  const distinct = phones.filter((entry, i) => !phones.slice(0, i).some(other => samePhone(other.phone, entry.phone)))
  const compared = `${names.size} name${names.size === 1 ? '' : 's'}, ${distinct.length} phone${distinct.length === 1 ? '' : 's'}, ${found.locations.length} address${found.locations.length === 1 ? '' : 'es'} from JSON-LD`
  const read = await stated(found, ctx)
  if (names.size === 0 && phones.length === 0 && found.locations.length === 0) return { problems: [], compared: 'no JSON-LD facts to compare', read }

  const shown = phonesIn(read.text)
  const folded = ` ${fold(read.text)} `
  const isKnown = (place: Place | undefined) => (place ? read.known.has(place) : read.allRead)
  const problems: string[] = []
  const missingNames = read.allRead ? [...names].filter(name => !folded.includes(` ${fold(name)} `)) : []
  if (missingNames.length) problems.push(`the JSON-LD name ${missingNames.map(name => `"${name}"`).join(', ')} isn't in the visible text`)
  for (const { phone, whose, place } of distinct) {
    if (isKnown(place) && !shown.some(other => samePhone(other, phone)))
      problems.push(`the JSON-LD phone ${phone} (${whose}) isn't in the visible text${shown.length ? `, which shows ${some(shown, 3, ', ')}` : ''}`)
  }
  const unshown = found.locations.filter(place => isKnown(place) && place.street && !hasAddress(read.text, place))
  if (unshown.length) {
    const listed = some(
      unshown.map(place => `${place.name}: ${place.street}`),
      3,
      ', ',
    )
    problems.push(`${unshown.length} of ${found.locations.length} JSON-LD addresses aren't in the visible text: ${listed}`)
  }
  return { problems, compared, read }
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i

/**
 * A way to reach the business in the visible text: a phone number or an e-mail address. A business that publishes no
 * phone (only e-mail) is reachable; the phone is then not a fact of its to state, and nothing to compare.
 */
export function contactProblem(text: string) {
  if (phonesIn(text).length > 0 || EMAIL.test(text)) return undefined
  return 'no phone number or e-mail address in the visible text of the home and contact pages'
}

async function judge(ctx: Context, found: Survey): Promise<Outcome> {
  const read = [found.home, ...(found.contact ? [found.contact] : [])]
  const { problems, compared, read: text } = await napProblems(found, ctx)
  const unreachableBy = contactProblem(text.text)
  if (unreachableBy && text.allRead) problems.push(unreachableBy)
  const against = read.map(page => pathOf(page.final)).join(', ')
  // no answer of the judge's would count with anything unknown, so it isn't asked then
  const gate = locationVerdict(found, problems, text.unknown, named => ({ state: 'fail', evidence: `${some(named, 4)} (${compared}, against ${against})` }), {
    state: 'pass',
    evidence: `${compared}, against ${against}`,
  })
  if (gate.state !== 'pass') return gate
  const outcome = await askAbout(
    ctx,
    read.map(page => page.final),
    await jsonLdSection(read.map(page => ({ url: page.final, html: page.html }))),
  )
  const notes = [compared, found.contact ? '' : 'the home page links no contact page'].filter(Boolean)
  return { ...outcome, evidence: `${outcome.evidence}; ${notes.join('; ')}` }
}

/**
 * The business's name, address, a way to reach it (phone or e-mail) and hours are stated in plain text, and the same in
 * its JSON-LD. The comparison runs in code; whether the text states the facts at all is judged by an AI on the fields of
 * the home and contact pages.
 */
export default async function facts(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await survey(ctx)
  if (!found) return unreachable(ctx)
  return judge(ctx, found)
}
