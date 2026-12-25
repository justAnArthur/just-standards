import { type Context, type Outcome, pathOf, sameUrl } from 'just-standards/sdk'
import { linksOf, PRIVACY, PRIVACY_HREF } from 'just-standards/sdk/links'
import { legalLinksOf } from '../../language.ts'
import { crawledSite } from 'just-standards/sdk/site'
import {
  baselineOf,
  companyIds,
  type LegalPage,
  type Lexicon,
  legalNames,
  matchIn,
  names,
  operatorNames,
  readLanguage,
  reads,
  readLegalPage,
  rendersInBrowser,
  validId,
} from 'just-standards/sdk/legal'

const SHOWN = 4
/** Fewer words than this is a notice, not the information Articles 13 and 14 list. */
export const MIN_WORDS = 250
/** Of the data subject's rights (access, rectification, erasure, restriction, portability, objection, a complaint), at least this many named. */
const MIN_RIGHTS = 3

// The text is lowercased before it is matched; a word edge is `(?<!\p{L})`, which `\b` is not for "č" or "á".
/** Why the data is processed. */
export const PURPOSES: Lexicon = {
  sk: /účel/u,
  cs: /účel/u,
  en: /purpose/u,
  de: /zweck/u,
  fo: /endamál|føremál/u,
  da: /formål/u,
  sv: /ändamål|syfte/u,
  nl: /doeleind|(?<!\p{L})doel(?:en)?(?!\p{L})/u,
  fi: /tarkoitu/u,
  pl: /(?<!\p{L})cel(?:u|em|ach|e|ów)?(?!\p{L})/u,
  hu: /(?<!\p{L})cél/u,
  fr: /finalit/u,
  es: /finalidad/u,
  it: /finalità/u,
  pt: /finalidade/u,
  ro: /(?<!\p{L})scop/u,
}

/** The rights of Articles 15-22 and 77, per language. */
export const RIGHTS: Record<string, RegExp[]> = {
  sk: [/prístup/u, /oprav/u, /výmaz/u, /obmedzen/u, /prenosn/u, /námietk/u, /sťažnos|úrad na ochranu osobných údajov|dozorn/u],
  cs: [/přístup/u, /oprav/u, /výmaz/u, /omezen/u, /přenositeln/u, /námitk/u, /stížnost|úřad pro ochranu osobních údajů|dozorov/u],
  en: [/(?<!\p{L})access(?!\p{L})/u, /rectif|correct/u, /erasure|delet/u, /restrict/u, /portab/u, /(?<!\p{L})object/u, /complain|supervisory authority/u],
  de: [/auskunft/u, /berichtigung/u, /löschung/u, /einschränkung/u, /übertragbarkeit/u, /widerspruch/u, /beschwerde|aufsichtsbehörde/u],
  fo: [/innlit|atgongd/u, /rætting|rætta/u, /strik|sletting/u, /avmark/u, /flyt/u, /mótmæl/u, /kær|dátueftirlit/u],
  da: [/indsigt/u, /berigtig|rettelse/u, /sletning/u, /begrænsning/u, /dataportabilitet|overfør/u, /indsigelse/u, /klage|datatilsynet/u],
  sv: [
    /tillgång|registerutdrag/u,
    /rättelse|rätta/u,
    /radering|bli bortglömd/u,
    /begränsning/u,
    /dataportabilitet|överför/u,
    /invänd/u,
    /klagomål|klaga|imy|integritetsskyddsmyndighet|tillsynsmyndighet/u,
  ],
  nl: [
    /inzage/u,
    /rectificatie|correctie|verbeter/u,
    /verwijder|gegevenswissing|vergetelheid/u,
    /beperking/u,
    /overdraag|dataportabiliteit/u,
    /bezwaar/u,
    /klacht|autoriteit persoonsgegevens|toezichthoud/u,
  ],
  fi: [/tarkastus|pääsy/u, /oikaisu|oikaista/u, /poista|poisto/u, /rajoitta/u, /siirtä/u, /vastust/u, /valitus|valvontaviranomai|tietosuojavaltuutet/u],
  pl: [/dostęp/u, /sprostowan/u, /usunięci/u, /ograniczen/u, /przenoszeni/u, /sprzeciw/u, /skarg|uodo|organu nadzorcz/u],
  hu: [/hozzáférés/u, /helyesbítés/u, /törlés/u, /korlátozás/u, /hordozhatóság/u, /tiltakozás/u, /panasz|naih|felügyeleti/u],
  fr: [/accès/u, /rectification/u, /effacement/u, /limitation/u, /portabilité/u, /opposition/u, /réclamation|cnil|autorité de contrôle/u],
  es: [/acceso/u, /rectificación/u, /supresión/u, /limitación/u, /portabilidad/u, /oposición/u, /reclamación|aepd|autoridad de control/u],
  it: [/accesso/u, /rettifica/u, /cancellazione/u, /limitazione/u, /portabilità/u, /opposizione/u, /reclamo|garante/u],
  pt: [/acesso/u, /retifica|rectifica/u, /apagamento|eliminação/u, /limitação/u, /portabilidade/u, /oposição/u, /reclamação|cnpd|autoridade de controlo/u],
  ro: [
    /acces/u,
    /rectificare/u,
    /[șş]tergere|stergere/u,
    /restric[țţt]ionare/u,
    /portabilitate/u,
    /opozi[țţt]ie/u,
    /plângere|plangere|anspdcp|autoritatea de supraveghere/u,
  ],
}

/**
 * What a privacy policy, read in the language `lang` of the page that links it, lacks; empty when it holds the substance.
 * In a language the lexicons can't read, only what needs no words is judged: the length, the language and the controller.
 */
export function policyGaps(page: Extract<LegalPage, { text: string }>, lang: string | undefined, operator: string[]) {
  const gaps: string[] = []
  if (page.words < MIN_WORDS) gaps.push(`${page.words} words, under ${MIN_WORDS}`)
  const read = lang ? readLanguage(page.html, page.text, lang) : page.lang
  if (lang && read && read !== lang) gaps.push(`is in ${read}, not ${lang}`)
  // the controller: the operator the site names, else a company with its legal form or a valid company ID the policy
  // itself gives (a footer may name the web agency or a parent brand)
  const controller = names(page.text, operator) ?? legalNames(page.text)[0] ?? companyIds(page.text).find(id => validId(id.label, id.number))
  if (!controller)
    gaps.push(
      operator.length ? `does not name the controller (${operator.slice(0, 2).join(' or ')})` : 'names no controller (a company with its legal form or ID)',
    )
  if (!reads(PURPOSES, lang)) return gaps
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
  const site = await crawledSite({ asset })
  if (!('home' in site)) return site
  const { home, read } = site
  if (await rendersInBrowser(home.html))
    return {
      state: 'error',
      evidence: `${home.url} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }

  const entries: { url: string; final: string; lang?: string; policies: string[]; also?: string }[] = []
  for (const page of read) {
    const { named, also, lang } = await legalLinksOf(page.html, await linksOf(page.html, page.final), PRIVACY, PRIVACY_HREF)
    entries.push({ url: page.url, final: page.final, lang, policies: named.map(link => link.href), also: also[0]?.text })
  }
  const linked = [...new Set(entries.flatMap(entry => entry.policies))]
  const [baseline, operator] = await Promise.all([baselineOf(home.final), operatorNames(home.html)])
  const policies = new Map(await Promise.all(linked.map(async url => [url, await readLegalPage(url, baseline)] as const)))

  const unlinked: string[] = []
  // one policy read the same way from many pages is said once, with how many pages link it
  const weak = new Map<string, number>()
  const good = new Set<string>()
  // why a page's policy can't be judged: the host refused the checker a policy it links
  const unread = new Set<string>()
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
    if (!reason) continue
    if (entry.policies.some(url => 'refused' in (policies.get(url) as LegalPage))) unread.add(reason)
    else weak.set(reason, (weak.get(reason) ?? 0) + 1)
  }

  const failures = [...unlinked, ...[...weak].map(([why, count]) => `the privacy policy linked from ${count} page${count > 1 ? 's' : ''}: ${why}`)]
  if (failures.length === 0 && unread.size) return { state: 'error', reason: 'refused', evidence: [...unread].slice(0, SHOWN).join('; ') }
  if (failures.length === 0) {
    const shown = [...good].slice(0, 2).map(pathOf).join(', ')
    const unworded = [...new Set(entries.map(entry => entry.lang).filter(lang => !reads(PURPOSES, lang)))]
    const note = unworded.length
      ? `; in ${unworded.join(', ')} the purposes and rights were not read (no word list for the language): only the length, the language and the controller were checked`
      : ''
    return {
      state: 'pass',
      evidence: `${read.length} pages link a privacy policy that names the controller, the purposes and the data subject's rights (${shown})${note}`,
    }
  }
  const more = failures.length > SHOWN ? `; and ${failures.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `${failures.slice(0, SHOWN).join('; ')}${more} (${read.length} pages checked)` }
}
