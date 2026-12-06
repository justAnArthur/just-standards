import type { Context, Outcome } from 'just-standards/sdk'
import { htmlOf, langOf, legalLinks, linksOf, pathOf, PRIVACY, TERMS, TERMS_HREF } from 'just-standards/sdk/links'
import { baselineOf, type LegalPage, type Lexicon, matchIn, readLegalPage } from '../../legal.ts'

/** Fewer words than this is a link target, not terms a consumer can read before ordering. */
export const MIN_WORDS = 250

const NOT_TERMS = new RegExp(
  `${Object.values(PRIVACY)
    .map(pattern => pattern.source)
    .join('|')}|cookie`,
)

/** What the Consumer Rights Directive (Art. 6) asks the terms to say, per language. */
export const TOPICS: Record<string, Lexicon> = {
  'the price and payment': {
    sk: /\bcen[aeyu]?\b|platb|úhrad/,
    cs: /\bcen[aeyu]?\b|platb|úhrad/,
    en: /\bprice|payment|\bfees?\b/,
    de: /preis|zahlung|entgelt/,
    fo: /prís|gjald|betaling/,
    da: /\bpris|betaling/,
    pl: /\bcen[aeyu]?\b|płatno/,
    hu: /\bár\b|\bárak|fizetés|díj/,
    fr: /\bprix\b|paiement/,
    es: /precio|pago/,
    it: /prezz|pagament/,
  },
  'withdrawal or cancellation': {
    sk: /odstúp\S* od zmluv|storn|zrušen/,
    cs: /odstoup\S* od smlouv|storn|zrušen/,
    en: /withdraw|cancel/,
    de: /widerruf|rücktritt|storn/,
    fo: /angr|uppsig|avlýs/,
    da: /fortrydelse|annuller|afbestil/,
    pl: /odstąpieni|anulow/,
    hu: /elállás|lemondás/,
    fr: /rétractation|annulation/,
    es: /desistimiento|cancelaci/,
    it: /recesso|cancellazion|disdett/,
  },
  'complaints or liability': {
    sk: /reklamáci|zodpovednos|sťažnos/,
    cs: /reklamac|odpovědnost|stížnost/,
    en: /complain|liabilit|warrant|claims?\b/,
    de: /gewährleistung|haftung|beschwerde|reklamation/,
    fo: /kær|ábyrgd|klag/,
    da: /reklamation|klage|ansvar/,
    pl: /reklamacj|odpowiedzialno/,
    hu: /panasz|felelősség|szavatoss/,
    fr: /réclamation|garantie|responsabilit/,
    es: /reclamaci|garantía|responsabilidad/,
    it: /reclam|garanzia|responsabilit/,
  },
}

/** Why a terms page, read in the home page's language `lang`, can't count as the terms; empty when it can. */
export function termsGaps(page: Extract<LegalPage, { text: string }>, lang: string | undefined) {
  const gaps: string[] = []
  if (page.words < MIN_WORDS) gaps.push(`${page.words} words, under ${MIN_WORDS}`)
  if (lang && page.lang && page.lang !== lang) gaps.push(`is in ${page.lang}, not ${lang}`)
  return gaps
}

/**
 * The home page links the terms (or rental conditions, or the complaints procedure) in its language, and they are terms:
 * HTML pages in that language, long enough to read, that between them cover the price and payment, withdrawal or
 * cancellation, and complaints or liability.
 */
export default async function terms({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const home = await htmlOf(asset.url)
  if (!home) return { state: 'error', evidence: `${asset.url} did not answer 200` }
  const lang = langOf(home.html)
  const { named, also } = legalLinks(await linksOf(home.html, home.final), TERMS, TERMS_HREF, lang, NOT_TERMS)
  if (named.length === 0) {
    const elsewhere = also[0] ? `; it links "${also[0].text}", not in ${lang}` : ''
    return { state: 'fail', evidence: `the home page links no terms or rental conditions${lang ? ` in its language (${lang})` : ''}${elsewhere}` }
  }

  const baseline = await baselineOf(home.final)
  const pages = await Promise.all(named.slice(0, 6).map(async link => ({ link, page: await readLegalPage(link.href, baseline) })))
  const problems: string[] = []
  const read: { label: string; text: string }[] = []
  for (const { link, page } of pages) {
    const gaps = 'problem' in page ? [page.problem] : termsGaps(page, lang)
    if (gaps.length) problems.push(`"${link.text}" ${pathOf(link.href)} ${gaps.join(', ')}`)
    else if ('text' in page) read.push({ label: `"${link.text}" ${pathOf(link.href)}`, text: page.text })
  }
  if (read.length === 0) return { state: 'fail', evidence: problems.join('; ') }

  const missing = Object.entries(TOPICS)
    .filter(([, words]) => !read.some(page => matchIn(words, lang, page.text)))
    .map(([topic]) => topic)
  const shown = read.slice(0, 3).map(page => page.label)
  if (missing.length) {
    const where = lang ? ` in ${lang}` : ''
    return {
      state: 'fail',
      evidence: `${shown.join(', ')} say nothing${where} about ${missing.join(', ')}${problems.length ? `; ${problems.join('; ')}` : ''}`,
    }
  }
  return {
    state: 'pass',
    evidence: `${shown.join(', ')} cover the price, withdrawal or cancellation, and complaints${problems.length ? `; ${problems.join('; ')}` : ''}`,
  }
}
