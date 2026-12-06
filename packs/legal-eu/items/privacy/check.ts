import { type Context, crawl, type Outcome, pathOf, sameUrl } from 'just-standards/sdk'
import { langOf, legalLinks, linksOf, PRIVACY, PRIVACY_HREF } from 'just-standards/sdk/links'
import { baselineOf, type LegalPage, type Lexicon, legalNames, matchIn, names, operatorNames, readLegalPage, validIco } from '../../legal.ts'

const SHOWN = 4
/** Fewer words than this is a notice, not the information Articles 13 and 14 list. */
export const MIN_WORDS = 250
/** Of the data subject's rights (access, rectification, erasure, restriction, portability, objection, a complaint), at least this many named. */
const MIN_RIGHTS = 3

/** Why the data is processed. */
const PURPOSES: Lexicon = {
  sk: /účel/,
  cs: /účel/,
  en: /purpose/,
  de: /zweck/,
  fo: /endamál|føremál/,
  da: /formål/,
  pl: /\bcel(?:u|em|ach|e|ów)?\b/,
  hu: /\bcél/,
  fr: /finalit/,
  es: /finalidad/,
  it: /finalità/,
}

/** The rights of Articles 15-22 and 77, per language. */
const RIGHTS: Record<string, RegExp[]> = {
  sk: [/prístup/, /oprav/, /výmaz/, /obmedzen/, /prenosn/, /námietk/, /sťažnos|úrad na ochranu osobných údajov|dozorn/],
  cs: [/přístup/, /oprav/, /výmaz/, /omezen/, /přenositeln/, /námitk/, /stížnost|úřad pro ochranu osobních údajů|dozorov/],
  en: [/\baccess\b/, /rectif|correct/, /erasure|delet/, /restrict/, /portab/, /\bobject/, /complain|supervisory authority/],
  de: [/auskunft/, /berichtigung/, /löschung/, /einschränkung/, /übertragbarkeit/, /widerspruch/, /beschwerde|aufsichtsbehörde/],
  fo: [/innlit|atgongd/, /rætting|rætta/, /strik|sletting/, /avmark/, /flyt/, /mótmæl/, /kær|dátueftirlit/],
  da: [/indsigt/, /berigtig|rettelse/, /sletning/, /begrænsning/, /dataportabilitet|overfør/, /indsigelse/, /klage|datatilsynet/],
  pl: [/dostęp/, /sprostowan/, /usunięci/, /ograniczen/, /przenoszeni/, /sprzeciw/, /skarg|uodo|organu nadzorcz/],
  hu: [/hozzáférés/, /helyesbítés/, /törlés/, /korlátozás/, /hordozhatóság/, /tiltakozás/, /panasz|naih|felügyeleti/],
  fr: [/accès/, /rectification/, /effacement/, /limitation/, /portabilité/, /opposition/, /réclamation|cnil|autorité de contrôle/],
  es: [/acceso/, /rectificación/, /supresión/, /limitación/, /portabilidad/, /oposición/, /reclamación|aepd|autoridad de control/],
  it: [/accesso/, /rettifica/, /cancellazione/, /limitazione/, /portabilità/, /opposizione/, /reclamo|garante/],
}

const IDS = /\b(?:IČO|IČ|ICO|CVR|V-tal)\s*:?\s*(\d[\d ]{6,10}\d)/gi

/** What a privacy policy, read in the language `lang` of the page that links it, lacks; empty when it holds the substance. */
export function policyGaps(page: Extract<LegalPage, { text: string }>, lang: string | undefined, operator: string[]) {
  const gaps: string[] = []
  if (page.words < MIN_WORDS) gaps.push(`${page.words} words, under ${MIN_WORDS}`)
  if (lang && page.lang && page.lang !== lang) gaps.push(`is in ${page.lang}, not ${lang}`)
  // the controller: the operator the site names, else any company with its legal form or a valid company ID
  const controller = operator.length
    ? names(page.text, operator)
    : (legalNames(page.text)[0] ?? [...page.text.matchAll(IDS)].map(match => match[1] ?? '').find(validIco))
  if (!controller)
    gaps.push(
      operator.length ? `does not name the controller (${operator.slice(0, 2).join(' or ')})` : 'names no controller (a company with its legal form or ID)',
    )
  if (!matchIn(PURPOSES, lang, page.text)) gaps.push(`states no purposes${lang ? ` in ${lang}` : ''}`)
  const lists = lang && RIGHTS[lang] ? [RIGHTS[lang]] : Object.values(RIGHTS)
  const lower = page.text.toLowerCase()
  const rights = Math.max(...lists.map(list => list.filter(right => right.test(lower)).length))
  if (rights < MIN_RIGHTS) gaps.push(`names ${rights} of the data subject's rights${lang ? ` in ${lang}` : ''}, under ${MIN_RIGHTS}`)
  return gaps
}

/**
 * Every page of the crawl links a privacy policy named in its own language, and the policy is one: an HTML page in that
 * language that names the controller, the purposes and the data subject's rights, not a soft 404 or a line of text.
 */
export default async function privacyPolicy({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url)
  const home = pages[0]
  if (!home || home.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  if (home.status >= 400) return { state: 'error', evidence: `${home.url} answered ${home.status}` }

  const read = pages.filter(page => page.status === 200 && page.html)
  const entries: { url: string; final: string; lang?: string; policies: string[]; also?: string }[] = []
  for (const page of read) {
    const lang = langOf(page.html)
    const { named, also } = legalLinks(await linksOf(page.html, page.final), PRIVACY, PRIVACY_HREF, lang)
    entries.push({ url: page.url, final: page.final, lang, policies: named.map(link => link.href), also: also[0]?.text })
  }
  const linked = [...new Set(entries.flatMap(entry => entry.policies))]
  const [baseline, operator] = await Promise.all([baselineOf(home.final), operatorNames(home.html)])
  const policies = new Map(await Promise.all(linked.map(async url => [url, await readLegalPage(url, baseline)] as const)))

  const unlinked: string[] = []
  // one policy read the same way from many pages is said once, with how many pages link it
  const weak = new Map<string, number>()
  const good = new Set<string>()
  for (const entry of entries) {
    if (entry.policies.length === 0) {
      // the crawl follows links, so it reads the policy itself, which needn't link itself
      if (linked.some(url => sameUrl(url, entry.url) || sameUrl(url, entry.final))) continue
      const elsewhere = entry.also ? `; it links "${entry.also}", not in ${entry.lang}` : ''
      unlinked.push(`${pathOf(entry.url)} links no privacy policy${entry.lang ? ` in its language (${entry.lang})` : ''}${elsewhere}`)
      continue
    }
    const why: string[] = []
    for (const url of entry.policies) {
      const policy = policies.get(url) as LegalPage
      const gaps = 'problem' in policy ? [policy.problem] : policyGaps(policy, entry.lang, operator)
      if (gaps.length === 0) {
        good.add(url)
        why.length = 0
        break
      }
      why.push(`${pathOf(url)} ${gaps.join(', ')}`)
    }
    const reason = why.join('; ')
    if (reason) weak.set(reason, (weak.get(reason) ?? 0) + 1)
  }

  const failures = [...unlinked, ...[...weak].map(([why, count]) => `the privacy policy linked from ${count} page${count > 1 ? 's' : ''}: ${why}`)]
  if (failures.length === 0) {
    const shown = [...good].slice(0, 2).map(pathOf).join(', ')
    return {
      state: 'pass',
      evidence: `${read.length} pages link a privacy policy that names the controller, the purposes and the data subject's rights (${shown})`,
    }
  }
  const more = failures.length > SHOWN ? `; and ${failures.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `${failures.slice(0, SHOWN).join('; ')}${more} (${read.length} pages checked)` }
}
