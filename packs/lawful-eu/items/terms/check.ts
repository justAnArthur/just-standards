import type { Context, Outcome } from 'just-standards/sdk'
import { htmlOf, linksOf, pathOf, TERMS, TERMS_HREF } from 'just-standards/sdk/links'
import { baselineOf, type LegalPage, type Lexicon, matchIn, readLanguage, readLegalPage, reads, rendersInBrowser } from 'just-standards/sdk/legal'
import { legalLinksOf } from '../../language.ts'
import { NOT_TERMS, sellsToBusinessesOnly } from '../../businesses-only.ts'
import { salesSign } from '../../sells.ts'
import { unreadHome } from 'just-standards/sdk/site'

export { salesSign }

/** Fewer words than this is a link target, not terms a consumer can read before ordering. */
export const MIN_WORDS = 250

// The text is lowercased before it is matched; a word edge is `(?<!\p{L})`, which `\b` is not for "á" or "ł".
/** What the Consumer Rights Directive (Art. 6) asks the terms of a sale to say, per language. */
export const TOPICS: Record<string, Lexicon> = {
  'the price and payment': {
    sk: /(?<!\p{L})cen[aeyu]?(?!\p{L})|platb|úhrad/u,
    cs: /(?<!\p{L})cen[aeyu]?(?!\p{L})|platb|úhrad/u,
    en: /(?<!\p{L})price|payment|(?<!\p{L})fees?(?!\p{L})/u,
    de: /preis|zahlung|entgelt/u,
    fo: /prís|gjald|betaling/u,
    da: /(?<!\p{L})pris|betaling/u,
    sv: /(?<!\p{L})pris|betalning/u,
    nl: /(?<!\p{L})prijs|prijzen|betaling/u,
    fi: /(?<!\p{L})hinta|hinnat|maksu/u,
    pl: /(?<!\p{L})cen[aeyu]?(?!\p{L})|płatno/u,
    hu: /(?<!\p{L})ár(?:a|ak|at|át|ának)?(?!\p{L})|fizetés|díj/u,
    fr: /(?<!\p{L})prix(?!\p{L})|paiement/u,
    es: /precio|(?<!\p{L})pago/u,
    it: /prezz|pagament/u,
    pt: /preço|pagamento/u,
    ro: /(?<!\p{L})pre[țţt](?:ul|uri)?(?!\p{L})|plat[ăa]/u,
  },
  'withdrawal or cancellation': {
    sk: /odstúp\S* od zmluv|storn|zrušen/u,
    cs: /odstoup\S* od smlouv|storn|zrušen/u,
    en: /withdraw|cancel/u,
    de: /widerruf|rücktritt|storn/u,
    fo: /angr|uppsig|avlýs/u,
    da: /fortrydelse|annuller|afbestil/u,
    sv: /ångerrätt|ånger|avbokning|avbeställ/u,
    nl: /herroeping|bedenktijd|annuler/u,
    fi: /peruutus|peruuttaa|peruminen/u,
    pl: /odstąpieni|anulow/u,
    hu: /elállás|lemondás/u,
    fr: /rétractation|annulation/u,
    es: /desistimiento|cancelaci/u,
    it: /recesso|cancellazion|disdett/u,
    pt: /livre resolução|desistência|cancelamento/u,
    ro: /retragere|anulare/u,
  },
  'complaints or liability': {
    sk: /reklamáci|zodpovednos|sťažnos/u,
    cs: /reklamac|odpovědnost|stížnost/u,
    en: /complain|liabilit|warrant|claims?(?!\p{L})/u,
    de: /gewährleistung|haftung|beschwerde|reklamation/u,
    fo: /kær|ábyrgd|klag/u,
    da: /reklamation|klage|ansvar/u,
    sv: /reklamation|klagomål|ansvar/u,
    nl: /klacht|aansprakelijk|garantie/u,
    fi: /reklamaatio|valitus|vastuu/u,
    pl: /reklamacj|odpowiedzialno/u,
    hu: /panasz|felelősség|szavatoss/u,
    fr: /réclamation|garantie|responsabilit/u,
    es: /reclamaci|garantía|responsabilidad/u,
    it: /reclam|garanzia|responsabilit/u,
    pt: /reclamaç|garantia|responsabilidade/u,
    ro: /reclama[țţt]i|garan[țţt]ie|răspundere/u,
  },
}

/** Why a terms page, read in the home page's language `lang`, can't count as the terms; empty when it can. */
export function termsGaps(page: Extract<LegalPage, { text: string }>, lang: string | undefined) {
  const gaps: string[] = []
  if (page.words < MIN_WORDS) gaps.push(`${page.words} words, under ${MIN_WORDS}`)
  const read = lang ? readLanguage(page.html, page.text, lang) : page.lang
  if (lang && read && read !== lang) gaps.push(`is in ${read}, not ${lang}`)
  return gaps
}

/**
 * A site that sells (prices, a cart, checkout, booking or a price list, Product/Offer data) links its terms from the home
 * page, in its language, and they are terms: HTML pages in that language, long enough to read, that cover, between them,
 * the price and payment, withdrawal or cancellation, and complaints or liability. A site that shows no sign of selling
 * makes no distance contracts the check can see, and no law asks it for terms: not applicable.
 */
export default async function terms({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const home = await htmlOf(asset.url)
  if (!home) return unreadHome({ asset })
  if (await rendersInBrowser(home.html))
    return {
      state: 'error',
      evidence: `${home.final} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const links = await linksOf(home.html, home.final)
  const sells = await salesSign(home.html, links, home.final)
  if (!sells)
    return {
      state: 'na',
      evidence:
        'the home page shows no sign of selling (no price of its own, cart, checkout, booking, price list or priced Product/Offer data): no terms are asked of it',
    }
  const { named, also, lang } = await legalLinksOf(home.html, links, TERMS, TERMS_HREF, NOT_TERMS)
  if (named.length === 0) {
    const elsewhere = also[0] ? `; it links "${also[0].text}", not in ${lang}` : ''
    return {
      state: 'fail',
      evidence: `the site sells (${sells}), and the home page links no terms or rental conditions${lang ? ` in its language (${lang})` : ''}${elsewhere}`,
    }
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
  // terms the host didn't let the checker read may hold what the others lack
  const unread = pages.some(({ page }) => 'refused' in page)
  if (read.length === 0) return unread ? { state: 'error', reason: 'refused', evidence: problems.join('; ') } : { state: 'fail', evidence: problems.join('; ') }

  const shown = read.slice(0, 3).map(page => page.label)
  const rest = problems.length ? `; ${problems.join('; ')}` : ''
  if (!reads(TOPICS['the price and payment'] as Lexicon, lang))
    return {
      state: 'pass',
      evidence: `${shown.join(', ')} are terms to read; the site sells (${sells}), but in ${lang} the price, withdrawal and complaints were not read (no word list for the language)${rest}`,
    }
  const missing = Object.entries(TOPICS)
    .filter(([, words]) => !read.some(page => matchIn(words, lang, page.text)))
    .map(([topic]) => topic)
  if (missing.length) {
    // what Art. 6 asks the terms to say is a consumer's to know; that there are terms to read (Art. 10(3)) is any customer's
    const businesses = await sellsToBusinessesOnly(home.html, links, home.final)
    if (businesses)
      return {
        state: 'pass',
        evidence: `${shown.join(', ')} are terms to read; the site sells (${sells}), to businesses only ("${businesses}"), so what consumer law asks them to say was not asked${rest}`,
      }
    const where = lang ? ` in ${lang}` : ''
    const evidence = `the site sells (${sells}), and ${shown.join(', ')} say nothing${where} about ${missing.join(', ')}${rest}`
    return unread ? { state: 'error', reason: 'refused', evidence } : { state: 'fail', evidence }
  }
  return { state: 'pass', evidence: `${shown.join(', ')} cover the price, withdrawal or cancellation, and complaints${rest}` }
}
