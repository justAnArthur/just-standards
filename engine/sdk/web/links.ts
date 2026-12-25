// What the eu-consumer items share: a page's links, its language, the words legal pages go by in each language, and
// a way to hand the right pages to an AI check.
import { ai, type Context, get, rankedLegalLinks, streamed } from '../../core/checks/index.ts'
import type { Outcome } from '../../core/workspace/index.ts'
import { refusal } from './firewall.ts'
import { anchorsOf } from './site.ts'

export { type FoundLink, linksFound, type PageProblem, pagesFound } from '../../core/checks/index.ts'

export interface Link {
  /** absolute, without its fragment */
  href: string
  /** the visible text, aria-label, title and image alt, lowercased and collapsed */
  text: string
}

/** Every http(s) link of a page, resolved against its URL, in document order. */
export async function linksOf(html: string, base: string): Promise<Link[]> {
  return (await anchorsOf(html)).flatMap(anchor => {
    let href: URL
    try {
      href = new URL(anchor.href, base)
    } catch {
      return []
    }
    if (!/^https?:$/.test(href.protocol)) return []
    href.hash = ''
    return [{ href: href.href, text: anchor.text.toLowerCase() }]
  })
}

/**
 * The distinct `urls` that answer 200 with their own page, in order; undefined ones are skipped, and so is one the host
 * refused the checker (a challenge can carry 200).
 */
export async function reachable(urls: (string | undefined)[]) {
  const distinct = [...new Set(urls.filter((url): url is string => Boolean(url)))]
  const answering = await Promise.all(
    distinct.map(async url => {
      try {
        const response = await get(url)
        await response.body?.cancel()
        return response.status === 200 && !refusal(response)
      } catch {
        return false
      }
    }),
  )
  return distinct.filter((_, i) => answering[i])
}

/** The primary language subtag of `<html lang>`: `sk` for `sk-SK`; undefined when there is none. */
export function langOf(html: string) {
  return html.match(/<html\b[^>]*\blang\s*=\s*["']?([a-z]{2,3})/i)?.[1]?.toLowerCase()
}

/** Words per language; a pattern matches the lowercased link text. */
export type Words = Record<string, RegExp>

export const PRIVACY: Words = {
  sk: /ochran\S* osobn|osobn\S* údaj|spracúv\S* osobn|súkromi/,
  cs: /ochran\S* osobn|osobní\S* údaj|soukromí/,
  en: /privacy|data protection|personal data|personal information/,
  de: /datenschutz|privatsphäre|dsgvo/,
  // Faroese: privatlív (privacy), persónsupplýsingar or persónupplýsingar (personal data), dátuvernd (data protection)
  fo: /privatlív|pers[oó]ns?uppl[yý]sing|d[aá]tuvern/,
  da: /privatliv|persondata|databeskyttelse/,
  pl: /prywatno|ochron\S* danych|rodo\b/,
  hu: /adatvédelm|adatkezel/,
  fr: /confidentialit|données personnelles|rgpd/,
  es: /privacidad|protección de datos/,
  it: /privacy|protezione dei dati|trattamento dei dati/,
  nl: /privacy|persoonsgegevens|gegevensbescherming/,
  sv: /integritet|personuppgift|dataskydd/,
  fi: /tietosuoja|yksityisyy|henkilötie/,
  pt: /privacidade|proteção de dados|dados pessoais/,
  ro: /confiden[țţt]ialitate|protec[țţt]ia datelor|date(?:le)? personale|date cu caracter personal/,
  '*': /\bgdpr\b/,
}
export const PRIVACY_HREF = /privacy|gdpr|osobn\w*-udaj|datenschutz|privatliv|persons?upplysing|datuvernd|integritet|tietosuoja|privacidade/

export const TERMS: Words = {
  sk: /obchodn\S* podmien|\bvop\b|podmien\S* prenájm|nájomn\S* zmluv|zmluvn\S* podmien|reklamačn\S* poriad/,
  cs: /obchodní podmín|\bvop\b|reklamační řád|podmínky pronájm/,
  en: /terms|conditions|\bt ?& ?c\b|complaints/,
  de: /\bagb\b|geschäftsbedingung|mietbedingung|nutzungsbedingung|beschwerde/,
  // Faroese: treytir (conditions), leigutreytir (rental conditions)
  fo: /treyt/,
  da: /betingelser|vilkår/,
  pl: /regulamin|warunki/,
  hu: /\bászf\b|feltétel/,
  fr: /conditions|\bcgv\b|\bcgu\b/,
  es: /condiciones|términos/,
  it: /condizioni|termini/,
  nl: /voorwaarden/,
  sv: /villkor/,
  fi: /ehdot|käyttöehdot/,
  pt: /termos|condições/,
  ro: /termeni|condi[țţt]ii/,
}
export const TERMS_HREF = /terms|conditions|podmienk|\bvop\b|agb|treytir|vilkar|reklamac|voorwaarden|villkor|ehdot|termos|termeni/
/** The complaints procedure, which the terms often hold; reported, not required. */
export const COMPLAINTS = /reklamačn\S* (poriad|podmien)|reklamační řád|complaints|beschwerde|reklamation|klagu|kæru/

export const CONTACT = /kontakt|contact|samband|kapcsolat|contatt|contacto/
export const IMPRINT = /impressum|imprint|legal notice|o nás|o nas|o-nas|about|o spoločnosti|o firme|um okkum|prevádzkovateľ|company info/

/** The patterns that hold for a page in `lang`: its own and the universal ones, or every language when it is unknown. */
export function wordsFor(words: Words, lang: string | undefined) {
  const own = lang && words[lang]
  const all = Object.values(words)
  return own ? [own, ...(words['*'] ? [words['*']] : [])] : all
}

const matchesAny = (text: string, patterns: RegExp[]) => patterns.some(pattern => pattern.test(text))

/**
 * The links that name a legal page in the page's language: by their text, or by the URL when the link has no text (an
 * icon). `also` lists links that name it in another language, for the evidence.
 */
export function legalLinks(links: Link[], words: Words, href: RegExp, lang: string | undefined, not?: RegExp) {
  const own = wordsFor(words, lang)
  const any = Object.values(words)
  const candidates = links.filter(link => !(not && not.test(link.text)))
  const named = candidates.filter(link => (link.text ? matchesAny(link.text, own) : href.test(pathOf(link.href))))
  const also = candidates.filter(link => link.text && !named.includes(link) && matchesAny(link.text, any))
  return { named: unique(named), also: unique(also) }
}

/** A link's path, decoded and lowercased, for matching slugs such as `/ochrana-osobnych-udajov`. */
export const pathOf = (url: string) => {
  const { pathname } = new URL(url)
  try {
    return decodeURI(pathname).toLowerCase()
  } catch {
    return pathname.toLowerCase()
  }
}

const unique = (links: Link[]) => links.filter((link, i) => links.findIndex(other => other.href === link.href) === i)

/** The first link (in document order) for the first pattern that any link matches, by text or by path. */
export function pick(links: Link[], patterns: RegExp[], host: string) {
  const own = links.filter(link => sameSite(link.href, host))
  for (const pattern of patterns) {
    const found = own.find(link => pattern.test(link.text) || pattern.test(pathOf(link.href)))
    if (found) return found.href
  }
}

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')
const sameSite = (url: string, host: string) => hostOf(url) === host

/** The status a URL ends on after redirects; 0 when it does not answer. */
export async function statusOf(url: string) {
  try {
    const response = await get(url)
    await response.body?.cancel()
    return response.status
  } catch {
    return 0
  }
}

export interface PageRead {
  url: string
  /** where it ended up */
  final: string
  html: string
}

/**
 * The page at `url` when it answers 200. `refused` (why, for the evidence) when the host refused the checker instead
 * (`answerOf`, a challenge that carries 200 too): nothing of the page was read. Undefined when it gave no page.
 */
export async function readPage(url: string): Promise<PageRead | { url: string; refused: string } | undefined> {
  try {
    const response = await get(url)
    const turnedAway = refusal(response)
    if (turnedAway || response.status !== 200) {
      await response.body?.cancel()
      return turnedAway ? { url, refused: `${pathOf(url)}: ${turnedAway}` } : undefined
    }
    return { url, html: streamed(await response.text()), final: response.url || url }
  } catch {
    return undefined
  }
}

/** The distinct `urls` read, in order, and why each the host refused the checker wasn't; undefined urls are skipped. */
export async function readPages(urls: (string | undefined)[]) {
  const distinct = [...new Set(urls.filter((url): url is string => Boolean(url)))]
  const answers = await Promise.all(distinct.map(readPage))
  return {
    pages: answers.flatMap(answer => (answer && 'html' in answer && answer.html ? [answer] : [])),
    refused: answers.flatMap(answer => (answer && 'refused' in answer ? [answer.refused] : [])),
  }
}

/** The page's HTML; undefined when it gave none, or was refused (`readPage` says which). */
export async function htmlOf(url: string) {
  const page = await readPage(url)
  return page && 'html' in page ? { html: page.html, final: page.final } : undefined
}

/**
 * What an outcome rests on when a page was refused. `missing`: something wasn't found (or all is met), which the refused
 * page could change. `wrong`: something on a page that was read is wrong, which no other page can change.
 */
export type Kind = 'missing' | 'wrong'

/**
 * `outcome`, unless the host refused the checker a page it could depend on (`refused`, from `readPages`): then couldn't
 * measure, `refused`. A `wrong` fail stands. An outcome that is already an error keeps its own.
 */
export function unlessUnread(outcome: Outcome, refused: readonly string[], kind: Kind): Outcome {
  if (!refused.length || outcome.state === 'error' || (kind === 'wrong' && outcome.state === 'fail')) return outcome
  const named = [...new Set(refused)].join('; ')
  return { state: 'error', reason: 'refused', evidence: `not every page could be read: ${named}; without it: ${outcome.evidence}` }
}

/**
 * The findings a fail may name, and its kind for `unlessUnread`: with a page refused, only what is wrong on the pages read
 * when there is any, since what is missing from them may be on that page.
 */
export function standing(findings: { text: string; kind: Kind }[], refused: readonly string[]) {
  const wrong = findings.filter(finding => finding.kind === 'wrong')
  const named = (refused.length && wrong.length ? wrong : findings).map(finding => finding.text)
  return { named, kind: (wrong.length ? 'wrong' : 'missing') as Kind }
}

/**
 * Asks the item's `prompt.md` of the given pages (each answering 200, the home page first), and names the pages read in
 * the evidence. `extra` is appended to the prompt: facts the stripped HTML loses, such as JSON-LD.
 */
export async function askAbout(ctx: Context, pages: string[], extra = ''): Promise<Outcome> {
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: extra ? `${prompt}\n\n${extra}` : prompt, pages }, ctx)
  return { ...outcome, evidence: `${outcome.evidence} (read ${pages.map(pathOf).join(', ')})` }
}

export interface LegalPages {
  home: string
  contact?: string
  imprint?: string
  terms?: string
  complaints?: string
  /** every link of the home page, for checks of their own */
  links: Link[]
}

/** The home page (after redirects) and the contact, imprint or about, terms and complaints pages it links on its own site. */
export async function legalPages(url: string): Promise<LegalPages | undefined> {
  const home = await htmlOf(url)
  if (!home) return undefined
  const links = await linksOf(home.html, home.final)
  const host = hostOf(home.final)
  const terms = Object.values(TERMS)
  // the general terms first: they open with who the operator is
  const general = [/obchodn\S* podmien|\bvop\b|obchodní podmín|geschäftsbedingung|\bagb\b|terms|treyt|vilkår|betingelser/, ...terms]
  return {
    home: home.final,
    contact: pick(links, [CONTACT], host),
    imprint: imprintOf(links, host),
    terms: pick(links, general, host),
    complaints: pick(links, [COMPLAINTS], host),
    links,
  }
}

/**
 * The page that states who runs the site, on the site itself: a link named as an imprint or legal notice by its text,
 * else by its path, else an about page by its whole text or its last path segment; the first in document order.
 */
const imprintOf = (links: Link[], host: string) => rankedLegalLinks(links, host)[0]

/** The distinct pages of `found` among `keys`, home first, keeping only those that answer 200. */
export function answering(found: LegalPages, keys: (keyof Omit<LegalPages, 'links' | 'home'>)[]) {
  return reachable([found.home, ...keys.map(key => found[key])])
}
