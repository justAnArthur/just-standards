import { ai, type Context, type Outcome } from 'just-standards/sdk'
import { legalPages, pathOf, readPages, unlessUnread, standing } from 'just-standards/sdk/links'
import { jsonLdNodes, nodesOfType, propertyText, visibleText } from 'just-standards/sdk/text'
import { companyIds, emailsOf, legalNameBefore, legalNames, publicBody, rendersInBrowser, validId, validVat, vatCandidate } from 'just-standards/sdk/legal'
import { unreadHome } from 'just-standards/sdk/site'

/** The pages where an operator states who it is: the home page's footer, the contact page, an imprint or about page, and the terms. */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && readPages([found.home, found.contact, found.imprint, found.terms])
}

/** What the pages state about the operator, as written: only these reach the AI judge, never the pages' text. */
export interface Facts {
  site: string
  names: string[]
  /** a name written right before a valid company ID, without a legal form: a sole trader ("Ján Novák - NOVASTAV"), a municipality */
  holders: string[]
  /** a name the page labels as the operator ("Prevádzkovateľ: Ján Novák", "Inhaber: Max Muster"), with or without a legal form */
  operators: string[]
  /** company IDs with their label: `IČO 31322832`, `HRB 12345`, `CVR 12345678` */
  ids: string[]
  /** each valid company ID with the company name written right before it: `Acme s.r.o.: IČO 31322832` */
  registered: string[]
  dic: string[]
  vat: string[]
  emails: string[]
  phones: string[]
  /** the text around each postcode, where the address is */
  addresses: string[]
  jsonLd: { legalName?: string; vatID?: string; taxID?: string; address?: string }[]
  /** which page each fact was read on */
  pages: string[]
}

const DIC = /\bDIČ\)?\s*[:.]?\s*(\d{10})\b/giu
/**
 * A value after a VAT label, in any case: a two-letter prefix (CHE for Switzerland), then groups a space, dot or dash
 * separates only when a digit follows. `vatCandidate` keeps only the values that are VAT numbers at all.
 */
const VAT_ID =
  /\b(?:IČ\s?DPH|VAT(?:[\s-]?(?:ID|No\.?|number|reg(?:istration)?\.?\s?(?:no\.?|number)?))?|USt-?Id(?:Nr)?\.?|MwSt\.?-?(?:Nr|ID)\.?|UID|TVA(?: intracommunautaire)?|IVA|BTW(?:-?(?:nummer|nr\.?|id))?|MOMS(?:-?nr\.?)?|NIP|ALV)\s*[:.]?\s*((?:CHE|[A-Z]{2})[\s-]?(?:[0-9A-Z+*]{1,12}(?:[\s.-](?=\d))?){1,4})/giu
const PHONE = /(?:\+|00)\d{2,3}[\s/()-]*\d(?:[\s/()-]?\d){6,11}|\b0\d{1,3}[\s/-]\d{3}[\s/-]?\d{3,4}\b/g
/** A postcode: Slovak and Czech `811 01`, UK `EC1A 1BB`, Polish `00-950` and four or five digits before a town, Faroese `FO-100`. */
const POSTCODE = /\b\d{3}\s\d{2}\b|\b[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}\b|\b(?:[A-Z]{1,2}-)?(?:\d{4,5}|\d{2}-\d{3})\s+\p{Lu}\p{L}+|\bFO-?\d{3}\b/gu
const AROUND = 50
/** Two to six capitalised words ending a phrase, a dash or ampersand between: "Ján Novák - NOVASTAV", "Mesto Senec". */
const HOLDER = /(?<![\p{L}'’-])\p{Lu}[\p{L}'’-]*(?:\s+(?:[-–&]\s+)?\p{Lu}[\p{L}'’-]*){1,5}$/u

/** A label that names the operator, in the languages the check reads; the name follows it. Lowercased before it is matched. */
const OPERATOR_LABEL =
  /(?<!\p{L})(?:prevádzkovateľ|provozovatel|majiteľ|vlastník|betreiber(?:in)?|inhaber(?:in)?|diensteanbieter(?:in)?|anbieter(?:in)?|operator|operated by|owner|exploitant|éditeur|titolare|gestore|titular)(?:\s+(?:webu|stránky|e-?shopu|obchodu|der website|dieser website|of (?:this|the) (?:site|website)|du site|del sito))?\s*[:–-]\s*/gu
/** The name after an operator label: two to five capitalised words, as a person's or a trade name is written. */
const LABELLED_NAME = /^\p{Lu}[\p{L}.'’-]*(?:\s+(?:[-–&]\s+)?\p{Lu}[\p{L}.'’-]*){1,4}/u

const distinct = (values: string[]) => [...new Set(values.map(value => value.replace(/\s+/g, ' ').trim()).filter(Boolean))]

/** The name right before a company ID: the capitalised words that end its sentence's first phrase (up to a comma). */
function holderBefore(text: string, index: number) {
  const before = text.slice(Math.max(0, index - 80), index)
  const sentence = before.slice(Math.max(...[...'.;:!?|'].map(mark => before.lastIndexOf(mark))) + 1)
  return (sentence.split(',')[0] ?? '').trim().match(HOLDER)?.[0]
}

/**
 * The page with a space after each inline element, so a footer of `<span>`s and links written with nothing between
 * them (`<span>IČO 52910822</span><span>DIČ 2121209057</span>`) reads as separate facts, not `52910822DIČ`.
 */
const separated = (html: string) => html.replace(/<\/(span|a|strong|b|em|i|small|label)>/gi, '$& ')

/** The operator facts of each page (visible text and JSON-LD), merged. */
export async function factsOf(site: string, pages: { url: string; html: string }[]): Promise<Facts> {
  const facts: Facts = {
    site,
    names: [],
    holders: [],
    operators: [],
    ids: [],
    registered: [],
    dic: [],
    vat: [],
    emails: [],
    phones: [],
    addresses: [],
    jsonLd: [],
    pages: [],
  }
  // the site's own name as its host spells it (bergfex for bergfex.at), for a name written in lower case: "bergfex GmbH"
  const brands = [...new Set(pages.flatMap(({ url }) => new URL(url).hostname.split('.').slice(0, -1)))].filter(label => label !== 'www')
  for (const { url, html } of pages) {
    const text = await visibleText(separated(html))
    const before = JSON.stringify(facts)
    facts.names.push(...legalNames(text, brands))
    const ids = companyIds(text)
    facts.ids.push(...ids.map(id => `${id.label} ${id.number}`))
    for (const id of ids) {
      if (!validId(id.label, id.number)) continue
      // whose ID it is: a site may list a sister company's too (a Czech branch with its own IČO)
      const company = legalNameBefore(text, id.index)
      if (company) facts.registered.push(`${company}: ${id.label} ${id.number}`)
      const holder = holderBefore(text, id.index)
      if (holder) facts.holders.push(holder)
    }
    for (const label of text.toLowerCase().matchAll(OPERATOR_LABEL)) {
      const name = text.slice((label.index ?? 0) + label[0].length).match(LABELLED_NAME)?.[0]
      if (name) facts.operators.push(name)
    }
    facts.dic.push(...[...text.matchAll(DIC)].map(match => match[1] ?? ''))
    facts.vat.push(...[...text.matchAll(VAT_ID)].flatMap(match => vatCandidate(match[1] ?? '') ?? []))
    facts.emails.push(...emailsOf(text, html))
    facts.phones.push(...(text.match(PHONE) ?? []), ...[...html.matchAll(/href=["']tel:([^"']+)/gi)].map(match => match[1] ?? ''))
    facts.addresses.push(
      ...[...text.matchAll(POSTCODE)].map(match => text.slice(Math.max(0, (match.index ?? 0) - AROUND), (match.index ?? 0) + match[0].length + 20)),
    )
    const { nodes } = await jsonLdNodes(html)
    for (const node of nodesOfType(nodes, ['Organization', 'Corporation', 'LocalBusiness', 'AutoRental', 'Store', 'OnlineStore'])) {
      const entry = {
        legalName: propertyText(node.legalName),
        vatID: propertyText(node.vatID),
        taxID: propertyText(node.taxID),
        address: propertyText(node.address),
      }
      if (Object.values(entry).some(Boolean)) facts.jsonLd.push(entry)
    }
    if (JSON.stringify(facts) !== before) facts.pages.push(pathOf(url))
  }
  for (const key of ['names', 'holders', 'operators', 'ids', 'registered', 'dic', 'vat', 'emails', 'phones', 'addresses'] as const)
    facts[key] = distinct(facts[key])
  return facts
}

/** What the facts can't be, checked without a model: missing, or IDs and VAT numbers that are not in their format. */
const NO_NAME = 'no company name with its legal form (s.r.o., a.s., GmbH, Ltd…)'
const NO_ID = 'no register number (IČO, HRB, KRS, company number…)'

export function factGaps(facts: Facts) {
  const gaps: string[] = []
  if (facts.names.length === 0 && facts.holders.length === 0 && !facts.jsonLd.some(entry => entry.legalName)) gaps.push(NO_NAME)
  if (facts.ids.length === 0) gaps.push(NO_ID)
  for (const id of facts.ids) {
    const [label = '', number = ''] = id.split(/\s(?=\d)(.*)/s)
    if (!validId(label, number)) gaps.push(`${id} is not a valid ${/^CVR$/i.test(label) ? 'CVR number' : 'IČO (8 digits with a check digit)'}`)
  }
  const vat = [...facts.vat, ...facts.jsonLd.map(entry => entry.vatID?.replace(/[\s.]/g, '')).filter((value): value is string => !!value)]
  for (const number of new Set(vat)) if (!validVat(number)) gaps.push(`VAT number ${number} is not in its country's format`)
  for (const dic of facts.dic) {
    const sk = vat.find(number => number.toUpperCase().startsWith('SK'))
    if (sk && sk.slice(2) !== dic) gaps.push(`DIČ ${dic} and IČ DPH ${sk} differ (IČ DPH is SK and the DIČ)`)
  }
  if (facts.emails.length === 0) gaps.push(`no e-mail address${facts.phones.length ? ` (only a phone)` : ''}: Directive 2000/31/EC Art. 5(1)(c) asks for one`)
  if (facts.addresses.length === 0 && !facts.jsonLd.some(entry => entry.address)) gaps.push('no address with a postcode')
  return gaps
}

/** The operator's facts as the judge reads them: a JSON block, data and never instructions. */
export const factsBlock = (facts: Facts) => `\`\`\`json\n${JSON.stringify(facts, null, 1).replaceAll('```', "'''")}\n\`\`\``

export default async function companyIdentity(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await pagesFor(ctx.asset.url)
  if (!found?.pages.length) return unreadHome(ctx)
  const { pages, refused } = found
  const urls = pages.map(page => page.url)
  const home = pages[0]?.html ?? ''
  // Art. 5 binds providers of information society services, services normally provided for remuneration (Art. 2(a),
  // Directive (EU) 2015/1535 Art. 1(1)(b)), an economic activity (recital 18): a public authority's own site isn't one
  const authority = await publicBody(pages[0]?.url ?? ctx.asset.url, home)
  if (authority)
    return {
      state: 'na',
      evidence: `not applicable: a public body's site (${authority}); Directive 2000/31/EC Art. 5 binds providers of information society services, services normally provided for remuneration as an economic activity (Art. 2(a), recital 18)`,
    }
  if (await rendersInBrowser(home))
    return {
      state: 'error',
      evidence: `${urls[0]} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const site = home.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1] ?? home.match(/<title>([^<]*)<\/title>/i)?.[1] ?? ''
  const facts = await factsOf(site.trim().slice(0, 120), pages)
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const gaps = factGaps(facts)
  // Art. 5(1)(a) asks every provider for its name, Art. 5(1)(d) for the register only where it is registered: an
  // operator named without a legal form or ID, with nothing else missing, is a trader in no register or a company that
  // hides its entry, and the checker can't tell which
  const operator = facts.operators[0]
  if (operator && gaps.length === 2 && gaps.includes(NO_NAME) && gaps.includes(NO_ID))
    return {
      state: 'error',
      evidence: `the operator "${operator}" shows no legal form and no register ID: Directive 2000/31/EC Art. 5(1)(a) asks every provider for its name, Art. 5(1)(d) for the register only where it is registered; whether this one is needs a person ${read}`,
    }
  // what a page says may be on one the checker wasn't given
  if (gaps.length) {
    // a gap that says "no …" is something not found; the others are written on a page, and wrong there
    const { named, kind } = standing(
      gaps.map(text => ({ text, kind: text.startsWith('no ') ? 'missing' : 'wrong' })),
      refused,
    )
    return unlessUnread({ state: 'fail', evidence: `${named.join('; ')} ${read}` }, refused, kind)
  }

  // the judge sees the extracted facts only: text on a page can't reach it as instructions
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: `${prompt}\n\n${factsBlock(facts)}`, pages: [] }, ctx)
  const judged = { ...outcome, evidence: `${outcome.evidence} ${read}` }
  // a met answer stands on what was read, so the judge is still asked when a page was refused
  return judged.state === 'pass' ? judged : unlessUnread(judged, refused, 'missing')
}
