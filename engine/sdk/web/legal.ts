// What checks of a site's legal pages share, whichever jurisdiction's pack they are in: reading a linked legal page as
// text, the operator's name, and the shape of company and VAT numbers.
import { get, select, streamed } from '../../core/checks/index.ts'
import { compatibleLanguages, detectLanguage } from '../language.ts'
import { refusal } from './firewall.ts'
import { jsonLdNodes, nodesOfType, normalize, propertyText, visibleText } from './text.ts'

/**
 * A legal page, read: its visible text and language, or why it isn't a page that could hold a legal text. `refused` when
 * the host refused the checker instead: the page wasn't read, so a check can't say what it lacks.
 */
export type LegalPage =
  { url: string; final: string; html: string; text: string; words: number; lang?: string } | { url: string; problem: string; refused?: true }

const wordCount = (text: string) => text.split(/\s+/).filter(word => /\p{L}/u.test(word)).length

/** The visible text of the home page and of a path that can't exist, to tell a real page from a soft 404 or the home page again. */
export async function baselineOf(url: string) {
  const origin = new URL(url).origin
  const [home, missing] = await Promise.all([textOf(url), textOf(`${origin}/standards-check-missing-${crypto.randomUUID().slice(0, 8)}`)])
  return [home, missing].filter((text): text is string => !!text)
}

async function textOf(url: string) {
  try {
    // compared word for word with the legal pages: all of them read for the check, none from earlier in a scan
    const response = await get(url, { cache: 'no-store' })
    if (!/html/.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return undefined
    }
    return await visibleText(streamed(await response.text()))
  } catch {
    return undefined
  }
}

/**
 * Fetches a linked legal page and reads it: it must answer 200 with HTML (a PDF can't be read, nor checked for what it
 * says) and not be the home page or the site's not-found text served again.
 */
export async function readLegalPage(url: string, baseline: string[]): Promise<LegalPage> {
  let response: Response
  try {
    response = await get(url, { cache: 'no-store' })
  } catch (error) {
    return { url, problem: `did not respond (${(error as Error).message})` }
  }
  const turnedAway = refusal(response)
  if (turnedAway) {
    await response.body?.cancel()
    return { url, problem: `wasn't read: ${turnedAway}`, refused: true }
  }
  const type = response.headers.get('content-type') ?? ''
  if (response.status !== 200 || !/html/.test(type)) {
    await response.body?.cancel()
    if (response.status !== 200) return { url, problem: `answered ${response.status}` }
    return { url, problem: `is ${/pdf/.test(type) ? 'a PDF' : type || 'not HTML'}, which can't be read as a page: publish the text as an HTML page` }
  }
  const html = streamed(await response.text())
  const text = await visibleText(html)
  if (baseline.some(other => other === text)) return { url, problem: 'serves the same text as the home page or a page that does not exist (a soft 404)' }
  return { url, final: response.url || url, html, text, words: wordCount(text), lang: readLanguage(html, text) }
}

/**
 * The language a page is read in: its `<html lang>`, unless the page is plainly written in `expected`, the language a
 * check has reason to expect (the one its own legal links are named in): `lang="en"` on a Slovak page linking "Ochrana
 * súkromia". Only those two are compared, which a short or listing-heavy page can't tip. A wrong attribute is Usable's
 * finding; the law asks for what visitors read.
 */
export function readLanguage(html: string, text: string, expected?: string) {
  const declared = html.match(/<html\b[^>]*\blang\s*=\s*["']?([a-z]{2,3})/i)?.[1]?.toLowerCase()
  if (!expected || !declared || compatibleLanguages(declared, expected)) return declared
  return detectLanguage(text, [declared, expected], PLAINLY)?.language === expected ? expected : declared
}
/** How many times the declared language's common words the expected language's must count. */
const PLAINLY = 3

/** Under this much visible text, with no link either, the page is an app shell its scripts fill in, or a bot challenge. */
const SHELL_CHARS = 500

/**
 * Whether the served page is an empty shell a client-side app renders, or a bot challenge served as a page (no text to
 * speak of, no link): checks that read
 * the served HTML can't tell what visitors see there, so they report that they couldn't check, never a finding.
 */
export async function rendersInBrowser(html: string) {
  return !/<a\b[^>]*\bhref=/i.test(html) && (await visibleText(html)).length < SHELL_CHARS
}

/** Patterns per language, `*` for any; `matchIn` reads the patterns for `lang`, or every language when it's unknown. */
export type Lexicon = Record<string, RegExp>

export function matchIn(lexicon: Lexicon, lang: string | undefined, text: string) {
  const own = lang && lexicon[lang] ? [lexicon[lang] as RegExp] : Object.values(lexicon)
  const lower = text.toLowerCase()
  return own.some(pattern => pattern.test(lower))
}

/** Whether a lexicon has words for `lang`: a language it can't read leaves its topics unjudged; an unknown one reads every language. */
export const reads = (lexicon: Lexicon, lang: string | undefined) => !lang || lang in lexicon

/** Legal forms that end a company's name: s.r.o., a.s., GmbH, Ltd, ApS, AB, Oy, d.o.o., S.L., B.V., Sp/f, Société anonyme… */
const FORM =
  /(?:spol\.\s?s\s?r\.\s?o\.|s\.\s?r\.\s?o\.|a\.\s?s\.|k\.\s?s\.|v\.\s?o\.\s?s\.|GmbH(?:\s?&\s?Co\.\s?KG)?|\bAG\b|\bUG\b|\bKG\b|\bOHG\b|\be\.\s?K\.|\bLtd\b\.?|\bLimited\b|\bLLC\b|\bLLP\b|\bPLC\b|\bplc\b|\bInc\b\.?|\bApS\b|\bA\/S\b|\bI\/S\b|\bP\/F\b|\bSp\/f\b|\bSp\.\s?f\.|\bAB\b|\bASA?\b|\bOyj?\b|\bOÜ(?!\p{L})|\bSIA\b|\bUAB\b|\bd\.\s?o\.\s?o\.|\bd\.\s?d\.|\bSE\b|\bS\.\s?A\.(?:\s?S\.)?|\bSAS\b|\bSARL\b|\bS\.\s?L\.(?:\s?U\.)?|\bS\.\s?p\.\s?A\.|\bSpA\b|\bS\.r\.l\.|\bSrl\b|\bSRL\b|\bLda\b\.?|\bB\.\s?V\.|\bBV\b|\bN\.\s?V\.|\bNV\b|sp\.\s?z\s?o\.\s?o\.|\bKft\.|\bZrt\.|\bNyrt\.|\bBt\.|Société (?:anonyme|par actions simplifiée)|Sociedad (?:Anónima|Limitada))/u
/**
 * Up to five capitalised words before a legal form, an optional comma between: "AVIS Budget Slovakia, s.r.o.". A dot
 * only inside a word ("Org.nr"), so a name doesn't run back over the end of a sentence.
 */
const WORD = "[\\p{Lu}\\d][\\p{L}\\d&'’-]*(?:\\.[\\p{L}\\d&'’-]+)*"
const NAMED = new RegExp(`((?:${WORD}\\s+){0,4}${WORD}),?\\s+(${FORM.source})`, 'gu')
/** A credit for who built the site, right before a name ("Web vytvorilo", "Design:", "Made by"): that agency isn't the operator. */
const CREDIT =
  /(?:(?:web(?:site)?|site|design(?:ed)?|made|created|developed|powered|built|reali[sz]ed|hosted)\s+by|vytvoril[ao]?|vytvořil[ao]?|realizáci[ae]|realizace|tvorba(?:\s+(?:webu?|stránky|stránok))?|web\s?design|webdizajn|dizajn|design|erstellt\s+von|umsetzung|programovanie)\s*[:–-]?\s*$/iu

/** A name of up to three words written in lower case before a legal form ("bergfex GmbH", "teenage engineering AB"). */
const LOWER_NAMED = new RegExp(`(?<![\\p{L}\\d])((?:[\\p{Ll}\\d][\\p{L}\\d&'’-]*\\s+){0,2}[\\p{Ll}\\d][\\p{L}\\d&'’-]*),?\\s+(${FORM.source})`, 'gu')

/** Host labels that name no brand: a shop's or an app's subdomain, a language's. */
const GENERIC_LABELS = new Set(['www', 'shop', 'eshop', 'e-shop', 'store', 'app', 'web', 'blog', 'online', 'site', 'home', 'info', 'mail', 'portal'])

/**
 * Company names with their legal form, as written in `text`, leaving out a web agency that a credit names. A name in
 * lower case counts only from one of `brands` on (the site's own, as its host spells it: `bergfex` for bergfex.at, never a
 * generic label such as `shop`): lower-case words before a form are otherwise prose ("mit der bergfex GmbH" names
 * "bergfex GmbH", "contracts with the GmbH" nothing).
 */
export function legalNames(text: string, brands: string[] = []) {
  const credited = (match: RegExpMatchArray) => CREDIT.test(text.slice(Math.max(0, (match.index ?? 0) - 40), match.index))
  const own = new Set(brands.map(brand => brand.toLowerCase()).filter(brand => brand.length >= 3 && !GENERIC_LABELS.has(brand)))
  const named = [...text.matchAll(NAMED)].filter(match => !credited(match)).map(match => `${(match[1] ?? '').trim()} ${(match[2] ?? '').trim()}`.trim())
  const lower = (own.size ? [...text.matchAll(LOWER_NAMED)] : []).flatMap(match => {
    const words = (match[1] ?? '').trim().split(/\s+/)
    const start = words.findIndex(word => own.has(word.toLowerCase()))
    return start === -1 || credited(match) ? [] : [`${words.slice(start).join(' ')} ${(match[2] ?? '').trim()}`]
  })
  return [...new Set([...named, ...lower])]
}

/** How far before a company ID its company's name may be written: "Infinity Forwarding, s. r. o., Jarošova 2961/1, 831 03 Bratislava, IČO …". */
const NAME_REACH = 160

/** The company name with a legal form written last before `index` (where a company ID is), within NAME_REACH characters. */
export function legalNameBefore(text: string, index: number) {
  return legalNames(text.slice(Math.max(0, index - NAME_REACH), index)).at(-1)
}

/** The operator's name as the site states it: JSON-LD `legalName` (or an organization's `name`), else names with a legal form in the visible text. */
export async function operatorNames(html: string) {
  const { nodes } = await jsonLdNodes(html)
  const orgs = nodesOfType(nodes, ['Organization', 'Corporation', 'LocalBusiness', 'AutoRental', 'Store', 'OnlineStore'])
  const legal = orgs.map(node => propertyText(node.legalName)).filter((name): name is string => !!name)
  const named = legalNames(await visibleText(html))
  const brand = orgs.map(node => propertyText(node.name)).filter((name): name is string => !!name)
  return [...new Set([...legal, ...named, ...(legal.length + named.length ? [] : brand)])]
}

/**
 * The first of `candidates` that `text` names (accents, case and punctuation aside). A name with a legal form also
 * counts without its leading words, down to one word and the form: "Kontakt Acme Rent s.r.o." is named by "Rent s.r.o.".
 */
export function names(text: string, candidates: string[]) {
  const haystack = ` ${normalize(text)} `
  const has = (value: string) => !!normalize(value) && haystack.includes(` ${normalize(value)} `)
  for (const candidate of candidates) {
    const form = candidate.match(new RegExp(`,?\\s*(${FORM.source})\\s*$`, 'u'))
    if (!form || form.index === undefined) {
      if (has(candidate)) return candidate
      continue
    }
    const words = candidate.slice(0, form.index).trim().split(/\s+/)
    for (let start = 0; start < words.length; start++) {
      const name = `${words.slice(start).join(' ')} ${form[1]}`
      if (has(name)) return name
    }
  }
}

/** A Slovak or Czech IČO: 8 digits, the last a mod-11 check digit over weights 8…2. */
export function validIco(value: string) {
  const digits = value.replace(/\s/g, '')
  if (!/^\d{8}$/.test(digits)) return false
  const sum = [...digits.slice(0, 7)].reduce((total, digit, i) => total + Number(digit) * (8 - i), 0)
  return (11 - (sum % 11)) % 10 === Number(digits[7])
}

/** A Danish CVR number: 8 digits whose weighted sum (2,7,6,5,4,3,2,1) is a multiple of 11. */
export function validCvr(value: string) {
  const digits = value.replace(/\s/g, '')
  if (!/^\d{8}$/.test(digits)) return false
  return [2, 7, 6, 5, 4, 3, 2, 1].reduce((total, weight, i) => total + weight * Number(digits[i]), 0) % 11 === 0
}

/**
 * The format of each VAT number after its country prefix: the EU's (VIES), the UK's, Norway's (MVA) and Switzerland's
 * (UID CHE-123.456.789, compacted to CH and E with nine digits); Slovakia's 10 digits must also be a multiple of 11.
 */
const VAT: Record<string, RegExp> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CH: /^E\d{9}(?:MWST|TVA|IVA)?$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/,
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  GB: /^\d{9}$|^\d{12}$|^(?:GD|HA)\d{3}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^\d{7}[A-W][A-I]?$|^\d[A-Z+*]\d{5}[A-W]$/,
  IT: /^\d{11}$/,
  LT: /^\d{9}$|^\d{12}$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  NO: /^\d{9}(?:MVA)?$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
  XI: /^\d{9}$|^\d{12}$/,
}

/** After a label: "nr" or "number", a French RCS's court, then the number. */
const ID_NUMBER = [
  String.raw`(?:[\s-]?(?:nr|no|nummer|number|číslo|NR|NO|NUMMER|NUMBER)\b)?\.?(?:(?<=RCS)(?:(?:\s+\p{Lu}[\p{L}-]+){1,2}\s+[AB]|\s+de\s+\p{Lu}[\p{L}-]+\s+sous le n\s?°))?`,
  // grouped in threes (31 322 832) or as Czech IČOs are (031 27 371); an Austrian FN ends in its check letter (293157p)
  String.raw`[)\]]?\s*[:.]?\s*(\d{1,3}(?:\s\d{3}){1,3}|\d{3}\s\d{2}\s\d{3}|\d{6}-\d{4}|\d{7}-\d|\d{4,12}(?:(?<=(?:FN|Firmenbuch|FIRMENBUCH)\S*\s*[:.]?\s*\d+)\s?[a-z]\b)?)(?!\d)`,
  // never an order's or a booking's: "Registration number: 12345678 of your order"
  String.raw`(?![\d\s]*\s(?:of|for)\s+(?:your|the|this|an?)\s+(?:order|booking|reservation|ticket|purchase|event))`,
].join('')
/** Words before a label that make its number an order's or a booking's: "your registration number", "Order ID". */
const NOT_A_COMPANY = String.raw`(?<!(?:order|booking|reservation|ticket|customer|your)\s)`

/**
 * A company register ID after its label, `IČO 31 322 832`, `HRB 12345`, `CVR-nr. 10150817`, `KvK 12345678`,
 * `RCS Paris B 123 456 789`, `RCS de Paris sous le n° 433 891 850`, `Org.nr 556123-4567`, `IČO: 031 27 371`,
 * `FN 293157p`: the label (without "nr", "number"), then the number. A label translated with the original in brackets,
 * `Company ID (IČO) 52910822`, `Firmennummer (IČO) 52910822`, is read by the original.
 */
const ID = new RegExp(
  NOT_A_COMPANY +
    String.raw`\b(IČO|IČ(?!\s?DPH)|ICO|CVR|HRB|HRA|KRS|REGON|KvK|RCS|SIRE[NT]|Org\.?\s?nr|FN|V-tal|Y-tunnus|Reg\.?\s?no|` +
    String.raw`Company (?:registration )?(?:number|no)|Registration (?:number|no)|Cégjegyzékszám)` +
    ID_NUMBER,
  'giu',
)
/**
 * Labels in English words that also name other numbers ("Order ID", "registration code" of an event), read only as a
 * company's or a register's, as a sentence starts them, in Title Case or in capitals: `Company ID: 35 892 030`, `Registry code 14532901`,
 * `Business ID 1234567-8`, `Registered number 01234567`, `Firmenbuchnummer: 293157p`, `Įmonės kodas 302299016`.
 */
const COMPANY_LABELS = [
  ...['Company ID', 'Company code', 'Company registration ID', 'Company registration code', 'Registered number', 'Registered no'],
  ...['Registered company number', 'Registered company no', 'Registry code', 'Registrikood', 'Business ID', 'Įmonės kodas', 'Firmenbuch'],
]
/** Each label as a sentence starts it, in Title Case and in capitals: never in lower-case prose. */
const spellings = (label: string) => [label, label.replace(/(?<![\p{L}])\p{Ll}/gu, char => char.toUpperCase()), label.toUpperCase()]
const COMPANY_ID = new RegExp(NOT_A_COMPANY + String.raw`(?<![\p{L}])(` + [...new Set(COMPANY_LABELS.flatMap(spellings))].join('|') + ')' + ID_NUMBER, 'gu')

/** The company register IDs `text` gives, with their label (its base: `CVR` for "CVR-nr.") and where each is written. */
export function companyIds(text: string) {
  const found = [...text.matchAll(ID), ...text.matchAll(COMPANY_ID)]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter((match, i, all) => i === 0 || (match.index ?? 0) >= (all[i - 1]!.index ?? 0) + all[i - 1]![0].length)
  return found.map(match => ({
    label: (match[1] ?? '').replace(/\s+/g, ' '),
    number: match[2] ?? '',
    index: match.index ?? 0,
  }))
}

/** Whether an ID is valid as far as its label tells: an IČO and a CVR have check digits; other registers' numbers are taken as written. */
export function validId(label: string, number: string) {
  if (/^(IČO|IČ|ICO)$/i.test(label)) return validIco(number)
  if (/^CVR$/i.test(label)) return validCvr(number)
  return true
}

/** Whether `value` is a VAT number in its country's format (spaces, dots, dashes aside); a Slovak one must also be a multiple of 11. */
export function validVat(value: string) {
  const compact = value.replace(/[\s.-]/g, '').toUpperCase()
  const country = compact.slice(0, 2)
  const rest = compact.slice(2)
  const format = VAT[country]
  if (!format?.test(rest)) return false
  return country !== 'SK' || BigInt(rest) % 11n === 0n
}

/**
 * The value after a VAT label, compacted, when it looks like a VAT number: an upper-case country prefix of the table, then
 * six digits or more. Words after the label ("excl. VAT AND SHIPPING", "VAT AT 20 %") are not a number and are skipped.
 */
export function vatCandidate(value: string) {
  const compact = value.replace(/[\s.-]/g, '')
  if (!(compact.slice(0, 2) in VAT) || (compact.match(/\d/g)?.length ?? 0) < 6) return undefined
  return compact
}

export const VAT_COUNTRIES = Object.keys(VAT)

/** An e-mail address as written. */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi
/** An address written against harvesters, in brackets: `info [at] acme [dot] sk`, `info(at)acme.de`. */
const OBFUSCATED = /[\w.+-]+\s*(?:\[at\]|\(at\)|\{at\}|\[@\]|\(@\))\s*[\w-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[\w-]+)*\s*(?:\.|\[dot\]|\(dot\))\s*[a-z]{2,}/gi
/** Cloudflare's e-mail protection: the address XOR-ed with its first byte, in `data-cfemail` or after `/cdn-cgi/l/email-protection#`. */
const CF_EMAIL = /data-cfemail=["']([0-9a-f]+)["']|\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/gi

/** The address Cloudflare's e-mail protection encoded: each byte XOR-ed with the first. */
export function cfDecode(hex: string) {
  const bytes = hex.match(/../g)?.map(pair => Number.parseInt(pair, 16)) ?? []
  const [key = 0, ...rest] = bytes
  const address = String.fromCharCode(...rest.map(byte => byte ^ key))
  return /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(address) ? address : undefined
}

/** Every e-mail address a page shows: as written, in a mailto: link, in brackets against harvesters, or behind Cloudflare's protection. */
export function emailsOf(text: string, html: string) {
  return [
    ...(text.match(EMAIL) ?? []),
    ...[...html.matchAll(/href=["']mailto:([^"'?]+)/gi)].map(match => match[1] ?? ''),
    ...(text.match(OBFUSCATED) ?? []),
    ...[...html.matchAll(CF_EMAIL)].flatMap(match => cfDecode(match[1] ?? match[2] ?? '') ?? []),
  ]
}

/**
 * Government zones: second-level domains only a state's own bodies are given (`gov.uk`, `gov.sk`, `gv.at`, `gouv.fr`,
 * `gob.mx`, `govt.nz`, `go.jp`), and a state's own domains (`admin.ch`, `bund.de`, `europa.eu`, `canada.ca`). A list,
 * never a pattern: on a flat ccTLD anyone may register `gov.de` or `gob.cz`, or a subdomain `shop.govt.sk`.
 */
const GOVERNMENT_ZONES = new Set([
  ...['uk', 'pl', 'pt', 'it', 'gr', 'si', 'hr', 'lv', 'ro', 'cy', 'mt', 'ie', 'sk', 'cz', 'br', 'za', 'sg', 'rw', 'in'].map(cc => `gov.${cc}`),
  ...['au', 'il', 'ng', 'gh', 'ph', 'my', 'pk', 'cn', 'hk', 'tw', 'co', 'tr', 'ua', 'kz', 'eg', 'sa', 'ae', 'bd', 'lk', 'np'].map(cc => `gov.${cc}`),
  ...['mx', 'pe', 'cl', 'ar', 'es', 'ec', 'bo', 'gt', 've', 'do', 'hn', 'sv', 'pa', 'ni'].map(cc => `gob.${cc}`),
  ...['fr', 'qc.ca', 'ci', 'sn', 'ht'].map(cc => `gouv.${cc}`),
  ...['jp', 'kr', 'id', 'th', 'ke', 'tz', 'ug'].map(cc => `go.${cc}`),
  ...['govt.nz', 'gv.at', 'gub.uy', 'gc.ca', 'canada.ca', 'admin.ch', 'bund.de', 'europa.eu'],
])
/** The US government's top-level domains. */
const GOVERNMENT_TLD = /\.(?:gov|mil)$/

/** Properties by which a page's WebSite or WebPage says who runs it; `about` and `mainEntity` say what it is about. */
const OPERATOR_OF = ['publisher', 'copyrightHolder']
/** Types of a node that is an organization: who may run a site. */
const ORGANIZATION = /Organization|Corporation|LocalBusiness|NGO|Store|Company/

type JsonLd = Record<string, unknown>
const typesOfNode = (node: JsonLd) =>
  [node['@type']]
    .flat()
    .filter(Boolean)
    .map(type => String(type).replace(/^.*[/#]/, ''))

/**
 * Who runs the page by its JSON-LD: the nodes its WebSite or WebPage names as publisher or copyright holder, by `@id`
 * or inline; without those, the organizations at the top level of its blocks. A node only listed in a `@graph` (a
 * funder, a partner), nested as another's property, or what the page is `about` is not who runs it.
 */
async function operatorNodes(html: string) {
  const roots: JsonLd[] = []
  const graph: JsonLd[] = []
  for (const block of await select(html, 'script[type="application/ld+json" i]')) {
    try {
      for (const node of [JSON.parse(block.text)].flat() as JsonLd[]) {
        if (!node || typeof node !== 'object') continue
        if (Array.isArray(node['@graph'])) graph.push(...(node['@graph'] as JsonLd[]).filter(entry => entry && typeof entry === 'object'))
        else roots.push(node)
      }
    } catch {
      // a block that doesn't parse declares nothing
    }
  }
  const all = [...roots, ...graph]
  const byId = new Map(all.flatMap(node => (typeof node['@id'] === 'string' ? [[node['@id'], node] as const] : [])))
  const pages = all.filter(node => typesOfNode(node).some(type => type === 'WebSite' || type === 'WebPage'))
  const named = pages.flatMap(page =>
    OPERATOR_OF.flatMap(key => [page[key]].flat()).flatMap(value => {
      if (!value || typeof value !== 'object') return []
      const node = value as JsonLd
      const target = typeof node['@id'] === 'string' ? byId.get(node['@id']) : undefined
      return [target ?? node]
    }),
  )
  return named.length ? named : roots.filter(node => typesOfNode(node).some(type => ORGANIZATION.test(type)))
}

/**
 * Whether the site is a public body's, and what says so: a host in a government zone, or its JSON-LD naming as who runs
 * it only `GovernmentOrganization`s (self-declared: the item's manual list says so). Undefined when nothing does, or
 * when the operators it names disagree (a company and a ministry): a public body on an ordinary domain without that
 * JSON-LD isn't told from a company, and an undecided site is checked.
 */
export async function publicBody(url: string, html: string) {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  const zone = [...GOVERNMENT_ZONES].find(zone => host === zone || host.endsWith(`.${zone}`))
  if (zone || GOVERNMENT_TLD.test(host)) return `${host} is a government domain`
  const operators = await operatorNodes(html)
  const own = operators.every(node => typesOfNode(node).includes('GovernmentOrganization')) ? operators[0] : undefined
  if (own) return `its JSON-LD declares a GovernmentOrganization${propertyText(own.name) ? ` (${propertyText(own.name)})` : ''}`
}
