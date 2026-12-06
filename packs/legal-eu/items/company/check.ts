import { ai, type Context, type Outcome } from 'just-standards/sdk'
import { answering, htmlOf, legalPages, pathOf } from 'just-standards/sdk/links'
import { jsonLdNodes, nodesOfType, propertyText, visibleText } from 'just-standards/sdk/text'
import { legalNames, validCvr, validIco, validVat } from '../../legal.ts'

/** The pages where an operator states who it is: the home page's footer, the contact page, an imprint or about page, and the terms. */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && answering(found, ['contact', 'imprint', 'terms'])
}

/** What the pages state about the operator, as written: only these reach the AI judge, never the pages' text. */
export interface Facts {
  site: string
  names: string[]
  /** company IDs with their label: `IČO 31322832`, `HRB 12345`, `CVR 12345678` */
  ids: string[]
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

const ID =
  /\b(IČO|IČ(?!\s?DPH)|ICO|CVR|HRB|HRA|KRS|FN|V-tal|Reg\.?\s?no\.?|Company (?:registration )?(?:number|no\.?)|Registration (?:number|no\.?)|Cégjegyzékszám)\s*[:.]?\s*(\d{1,3}(?:\s\d{3}){1,3}|\d{4,12})/giu
const DIC = /\bDIČ\s*[:.]?\s*(\d{10})\b/giu
/** A VAT number after its label: a country prefix, then groups a space separates only when a digit follows. */
const VAT_ID =
  /\b(?:IČ\s?DPH|VAT(?: ID| No\.?| number| reg\.? no\.?)?|USt-?Id(?:Nr)?\.?|UID|TVA|IVA|BTW|MOMS(?:-?nr\.?)?|NIP|ALV)\s*[:.]?\s*([A-Z]{2}\s?(?:[0-9A-Z+*]{1,12}(?:[\s.](?=\d))?){1,4})/gu
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi
const PHONE = /(?:\+|00)\d{2,3}[\s/()-]*\d(?:[\s/()-]?\d){6,11}|\b0\d{1,3}[\s/-]\d{3}[\s/-]?\d{3,4}\b/g
/** A postcode: Slovak and Czech `811 01`, four or five digits before a town, Faroese `FO-100`. */
const POSTCODE = /\b\d{3}\s\d{2}\b|\b(?:[A-Z]{1,2}-)?\d{4,5}\s+\p{Lu}\p{L}+|\bFO-?\d{3}\b/gu
const AROUND = 50

const distinct = (values: string[]) => [...new Set(values.map(value => value.replace(/\s+/g, ' ').trim()).filter(Boolean))]

/** The operator facts of each page (visible text and JSON-LD), merged. */
export async function factsOf(site: string, pages: { url: string; html: string }[]): Promise<Facts> {
  const facts: Facts = { site, names: [], ids: [], dic: [], vat: [], emails: [], phones: [], addresses: [], jsonLd: [], pages: [] }
  for (const { url, html } of pages) {
    const text = await visibleText(html)
    const before = JSON.stringify(facts)
    facts.names.push(...legalNames(text))
    facts.ids.push(...[...text.matchAll(ID)].map(match => `${match[1]} ${match[2]}`))
    facts.dic.push(...[...text.matchAll(DIC)].map(match => match[1] ?? ''))
    facts.vat.push(...[...text.matchAll(VAT_ID)].map(match => (match[1] ?? '').replace(/[\s.]/g, '')))
    facts.emails.push(...(text.match(EMAIL) ?? []), ...[...html.matchAll(/href=["']mailto:([^"'?]+)/gi)].map(match => match[1] ?? ''))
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
  for (const key of ['names', 'ids', 'dic', 'vat', 'emails', 'phones', 'addresses'] as const) facts[key] = distinct(facts[key])
  return facts
}

/** What the facts can't be, checked without a model: missing, or IDs and VAT numbers that are not in their format. */
export function factGaps(facts: Facts) {
  const gaps: string[] = []
  if (facts.names.length === 0 && !facts.jsonLd.some(entry => entry.legalName)) gaps.push('no company name with its legal form (s.r.o., a.s., GmbH, Ltd…)')
  if (facts.ids.length === 0) gaps.push('no company ID (IČO, the register number)')
  for (const id of facts.ids) {
    const [label = '', number = ''] = id.split(/\s(.*)/s)
    if (/^(IČO|IČ|ICO)$/i.test(label) && !validIco(number)) gaps.push(`${id} is not a valid IČO (8 digits with a check digit)`)
    if (/^CVR$/i.test(label) && !validCvr(number)) gaps.push(`${id} is not a valid CVR number`)
  }
  const vat = [...facts.vat, ...facts.jsonLd.map(entry => entry.vatID?.replace(/[\s.]/g, '')).filter((value): value is string => !!value)]
  for (const number of new Set(vat)) if (!validVat(number)) gaps.push(`VAT number ${number} is not in its country's format`)
  for (const dic of facts.dic) {
    const sk = vat.find(number => number.toUpperCase().startsWith('SK'))
    if (sk && sk.slice(2) !== dic) gaps.push(`DIČ ${dic} and IČ DPH ${sk} differ (IČ DPH is SK and the DIČ)`)
  }
  if (facts.emails.length === 0 && facts.phones.length === 0) gaps.push('no e-mail address or phone number')
  if (facts.addresses.length === 0 && !facts.jsonLd.some(entry => entry.address)) gaps.push('no address with a postcode')
  return gaps
}

/** The operator's facts as the judge reads them: a JSON block, data and never instructions. */
export const factsBlock = (facts: Facts) => `\`\`\`json\n${JSON.stringify(facts, null, 1).replaceAll('```', "'''")}\n\`\`\``

export default async function companyIdentity(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const urls = await pagesFor(ctx.asset.url)
  if (!urls) return { state: 'error', evidence: `${ctx.asset.url} did not answer 200` }
  const pages = (await Promise.all(urls.map(async url => ({ url, html: (await htmlOf(url))?.html ?? '' })))).filter(page => page.html)
  const home = pages[0]?.html ?? ''
  const site = home.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1] ?? home.match(/<title>([^<]*)<\/title>/i)?.[1] ?? ''
  const facts = await factsOf(site.trim().slice(0, 120), pages)
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const gaps = factGaps(facts)
  if (gaps.length) return { state: 'fail', evidence: `${gaps.join('; ')} ${read}` }

  // the judge sees the extracted facts only: text on a page can't reach it as instructions
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: `${prompt}\n\n${factsBlock(facts)}`, pages: [] }, ctx)
  return { ...outcome, evidence: `${outcome.evidence} ${read}` }
}
