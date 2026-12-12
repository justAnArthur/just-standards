import type { Context, Outcome } from 'just-standards/sdk'
import { htmlOf, langOf, type Link, legalLinks, linksOf, pathOf, PRIVACY, TERMS, TERMS_HREF } from 'just-standards/sdk/links'
import { jsonLdNodes, nodesOfType, visibleText } from 'just-standards/sdk/text'
import { baselineOf, type LegalPage, type Lexicon, matchIn, readLegalPage, reads } from 'just-standards/sdk/legal'

/** Fewer words than this is a link target, not terms a consumer can read before ordering. */
export const MIN_WORDS = 250

const NOT_TERMS = new RegExp(
  `${Object.values(PRIVACY)
    .map(pattern => pattern.source)
    .join('|')}|cookie`,
)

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

/** A link to a cart, checkout or booking, by its text or path: košík, Warenkorb, checkout, Rezervovať, book now. */
const SHOP =
  /(?<!\p{L})(?:cart|basket|checkout|košík|kosik|pokladň|pokladna|warenkorb|kasse|panier|carrito|carrello|koszyk|kosár|winkelwagen|varukorg|indkøbskurv|ostoskori|book(?:ing)?|rezerv|reservier|réserv|reserv|bestell|objedn|buy|kúpiť|koupit|kaufen|acheter|comprar|comprare|shop|e-?shop)/u
/** An amount with its currency, either side: 29 €, €29, 1 290 Kč, 9,90 EUR, 4990 Ft, 99 zł, 199 kr, £5. */
const PRICE =
  /(?:[€£$]|(?<!\p{L})(?:eur|czk|huf|pln|dkk|sek|nok|chf|ron|gbp))\s?\d|\d(?:[\d\s.,]*\d)?\s?(?:[€£$]|(?:eur|kč|czk|ft|huf|zł|pln|kr|dkk|sek|nok|chf|lei|ron|gbp)(?!\p{L}))/iu
const OFFERS = ['Product', 'ProductGroup', 'Offer', 'AggregateOffer']

/**
 * Whether the home page sells to consumers, and how it shows: a price, a link to a cart, checkout or booking, or
 * Product/Offer JSON-LD. Undefined when it shows none, and the terms are then terms of use.
 */
export async function salesSign(html: string, links: Link[]) {
  const { nodes } = await jsonLdNodes(html)
  if (nodesOfType(nodes, OFFERS).length) return 'Product or Offer JSON-LD'
  const shop = links.find(link => SHOP.test(link.text) || SHOP.test(pathOf(link.href)))
  if (shop) return `a link to "${shop.text || pathOf(shop.href)}"`
  const price = (await visibleText(html)).match(PRICE)?.[0]
  if (price) return `the price "${price.trim()}"`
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
 * HTML pages in that language, long enough to read. A site that sells (prices, a cart or booking, Product/Offer data)
 * needs them to cover, between them, the price and payment, withdrawal or cancellation, and complaints or liability.
 */
export default async function terms({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const home = await htmlOf(asset.url)
  if (!home) return { state: 'error', evidence: `${asset.url} did not answer 200` }
  const lang = langOf(home.html)
  const links = await linksOf(home.html, home.final)
  const { named, also } = legalLinks(links, TERMS, TERMS_HREF, lang, NOT_TERMS)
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

  const shown = read.slice(0, 3).map(page => page.label)
  const rest = problems.length ? `; ${problems.join('; ')}` : ''
  const sells = await salesSign(home.html, links)
  if (!sells)
    return {
      state: 'pass',
      evidence: `${shown.join(', ')} are terms to read; the home page sells nothing (no price, cart, booking or Product/Offer data), so the price, withdrawal and complaints are not asked${rest}`,
    }
  if (!reads(TOPICS['the price and payment'] as Lexicon, lang))
    return {
      state: 'pass',
      evidence: `${shown.join(', ')} are terms to read; the site sells (${sells}), but in ${lang} the price, withdrawal and complaints were not read (no word list for the language)${rest}`,
    }
  const missing = Object.entries(TOPICS)
    .filter(([, words]) => !read.some(page => matchIn(words, lang, page.text)))
    .map(([topic]) => topic)
  if (missing.length) {
    const where = lang ? ` in ${lang}` : ''
    return { state: 'fail', evidence: `the site sells (${sells}), and ${shown.join(', ')} say nothing${where} about ${missing.join(', ')}${rest}` }
  }
  return { state: 'pass', evidence: `${shown.join(', ')} cover the price, withdrawal or cancellation, and complaints${rest}` }
}
