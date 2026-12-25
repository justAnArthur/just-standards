import { unlessUnread } from 'just-standards/sdk/links'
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
} from 'just-standards/sdk/places'
import { visibleText } from 'just-standards/sdk/text'

const ORGANIZATIONS = /^(Organization|Corporation|LocalBusiness)$/

/** What a visitor reads of the pages where a business states its facts: home, contact, each location's page. Hidden text doesn't count. */
async function statedText(found: Survey, ctx: Context, refused: string[]) {
  const brand = brandOf(ctx)
  const pages = [found.home, ...(found.contact ? [found.contact] : [])]
  for (const place of found.locations) {
    const own = await locationPage(place, found, brand)
    if (!own.page) refused.push(...own.refused)
    else if (!pages.some(other => other.final === own.page?.final)) pages.push(own.page)
  }
  return (await Promise.all(pages.map(page => visibleText(page.html)))).join('\n')
}

/**
 * Where the JSON-LD and the visible text disagree: the business's name, phone and addresses from Organization and
 * LocalBusiness nodes on the home and contact pages must be written in the text a visitor reads (not in a hidden element).
 */
export async function napProblems(found: Survey, ctx: Context, refused: string[] = []) {
  const names = new Set<string>()
  const phones: { phone: string; whose: string }[] = []
  for (const source of [found.home, found.contact]) {
    if (!source) continue
    for (const node of (await jsonLd(source.html)).nodes) {
      const own = isLocalBusiness(node) || typesOf(node).some(type => ORGANIZATIONS.test(type))
      if (own && typeof node.name === 'string' && node.name.trim()) names.add(node.name.trim())
      if (own && typeof node.telephone === 'string' && node.telephone.trim())
        phones.push({ phone: node.telephone, whose: node.name ? String(node.name).trim() : 'the business' })
    }
  }
  for (const place of found.locations) if (place.telephone) phones.push({ phone: place.telephone, whose: place.name })
  const distinct = phones.filter((entry, i) => !phones.slice(0, i).some(other => samePhone(other.phone, entry.phone)))
  const compared = `${names.size} name${names.size === 1 ? '' : 's'}, ${distinct.length} phone${distinct.length === 1 ? '' : 's'}, ${found.locations.length} address${found.locations.length === 1 ? '' : 'es'} from JSON-LD`
  if (names.size === 0 && phones.length === 0 && found.locations.length === 0) return { problems: [], compared: 'no JSON-LD facts to compare' }

  const text = await statedText(found, ctx, refused)
  const shown = phonesIn(text)
  const folded = ` ${fold(text)} `
  const problems: string[] = []
  const missingNames = [...names].filter(name => !folded.includes(` ${fold(name)} `))
  if (missingNames.length) problems.push(`the JSON-LD name ${missingNames.map(name => `"${name}"`).join(', ')} isn't in the visible text`)
  for (const { phone, whose } of distinct) {
    if (!shown.some(other => samePhone(other, phone)))
      problems.push(`the JSON-LD phone ${phone} (${whose}) isn't in the visible text${shown.length ? `, which shows ${some(shown, 3, ', ')}` : ''}`)
  }
  const unshown = found.locations.filter(place => place.street && !hasAddress(text, place))
  if (unshown.length) {
    const listed = some(
      unshown.map(place => `${place.name}: ${place.street}`),
      3,
      ', ',
    )
    problems.push(`${unshown.length} of ${found.locations.length} JSON-LD addresses aren't in the visible text: ${listed}`)
  }
  return { problems, compared }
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
  const refused: string[] = found.unreadContact ? [found.unreadContact] : []
  const { problems, compared } = await napProblems(found, ctx, refused)
  const unreachableBy = contactProblem(await statedText(found, ctx, refused))
  if (unreachableBy) problems.push(unreachableBy)
  const against = read.map(page => pathOf(page.final)).join(', ')
  // every finding here is something not found in the text, which a refused page may hold
  if (problems.length) return unlessUnread({ state: 'fail', evidence: `${some(problems, 4)} (${compared}, against ${against})` }, refused, 'missing')
  // no answer of the judge's would count, so it isn't asked
  if (refused.length) return unlessUnread({ state: 'pass', evidence: `${compared}, against ${against}` }, refused, 'missing')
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
