import { siteOf } from 'just-standards/sdk'
import { baselineOf, readLegalPage } from 'just-standards/sdk/legal'
import { type Link, linksOf, pathOf, PRIVACY, TERMS, TERMS_HREF } from 'just-standards/sdk/links'
import { type JsonLdNode, jsonLdNodes, nodesOfType, visibleText } from 'just-standards/sdk/text'
import { withoutOthersOffers } from './others-offers.ts'

/**
 * A link to a cart, checkout or booking, by its text or path: košík, Warenkorb, checkout, Rezervovať, book now. Short
 * words stand alone ("shop", not "shopping"; "book", not "bookmark"); stems of verbs and nouns ("rezerv", "bestell",
 * "objedn") take any ending. A site that shows one deals with customers through it.
 */
const SHOP =
  /(?<!\p{L})(?:(?:cart|basket|checkout|košík|kosik|warenkorb|kasse|panier|carrito|carrello|koszyk|kosár|winkelwagen|varukorg|indkøbskurv|ostoskori|book(?:ing)?|buy|shop|e-?shop)(?!\p{L})|(?:pokladň|pokladna|rezerv|reservier|réserv|reserva|bestell|objedn|kúpiť|koupit|kaufen|acheter|comprar|comprare))/u
/**
 * A price list: pricing, Preise, cenník. As a link's text it counts only as the whole label, since "Preise" is also
 * prizes in German ("Preise & Auszeichnungen", prizes and awards); a path segment counts when it starts with one.
 */
const PRICE_LIST = /(?<!\p{L})(?:pricing|prices|preise|cenník|ceník|cennik|tarife?)(?!\p{L})/u
const PRICE_LIST_LABEL = new RegExp(`^(?:${PRICE_LIST.source})$`, 'u')
/** Longer than this, a link's text is a sentence or an image's description, not a shop's control. */
const MAX_LABEL = 40
/** Longer than this, a path segment is an article's slug ("preise-und-auszeichnungen"), not a shop's route. */
const MAX_SEGMENT = 20

/**
 * A path with a short segment that starts with a shop's word: `/kosik`, `/warenkorb`, `/checkout/cart`, on any site (a
 * shop's cart may live on its platform's domain); or a price list's, `/pricing`, only on this site, since another
 * site's /pricing is that site's own (a comparison linking a competitor's price list).
 */
const shopPath = (path: string, ours: boolean) =>
  path
    .toLowerCase()
    .split('/')
    .some(segment => segment.length <= MAX_SEGMENT && (SHOP.exec(segment)?.index === 0 || (ours && PRICE_LIST.exec(segment)?.index === 0)))
/** An amount with its currency, either side: 29 €, €29, 1 290 Kč, 9,90 EUR, 4990 Ft, 99 zł, 199 kr, £5. */
const PRICE =
  /(?:[€£$]|(?<!\p{L})(?:eur|czk|huf|pln|dkk|sek|nok|chf|ron|gbp))\s?\d|\d(?:[\d\s.,]*\d)?\s?(?:[€£$]|(?:eur|kč|czk|ft|huf|zł|pln|kr|dkk|sek|nok|chf|lei|ron|gbp)(?!\p{L}))/iu
/**
 * A scale after an amount whose currency comes first: "€480 miljoen", "€2,5 mld.", "€10 Mio.", "$300k", "£40m",
 * "€2.5bn". An amount in thousands or millions is a figure about money (a budget, a fund, a fine in the news), not a
 * price a consumer pays. The words are whole (never "billiger", "biljett", "tissue"); a bare k, m or bn counts only
 * written onto the digits, since "3 € k objednávke" is a preposition and "€12 m²" a price per square metre.
 */
const SCALE_WORD =
  /(?:thousands?|tausend|tisíc|tis\.|tys\.|ezer|millions?|millionen|miljoen(?:en)?|milion(?:y|ów|ů|u|ov)?|milión(?:y|ov)?|millió|millón|millones|milioni|milhões|mil\.|mio\.?|mln\.?|billions?|miljard(?:en)?|milliard(?:s|e|en)?|miliard(?:y|a|ów|ů|ov)?|milliárd|miliardi|mld\.?|mrd\.?|trillions?)/
const SCALE = new RegExp(`^[\\d\\s.,]*\\s${SCALE_WORD.source}(?!\\p{L})|^[\\d.,]*(?:k|m|bn|mn)(?![\\p{L}\\d²³])`, 'iu')
const OFFERS = ['Product', 'ProductGroup', 'Offer', 'AggregateOffer']

/** Whether a node says it costs nothing, by its own price or by that of each of its offers: what is free is not sold. */
function isFree(node: JsonLdNode): boolean {
  const offers = [node.offers ?? []].flat() as JsonLdNode[]
  if (offers.length) return offers.every(isFree)
  const spec = [node.priceSpecification ?? []].flat() as JsonLdNode[]
  const price = node.highPrice ?? node.price ?? spec[0]?.price
  return price !== undefined && price !== '' && Number(price) === 0
}

/**
 * Whether the home page at `home` sells, and how it shows: Product/Offer JSON-LD, a link to a cart, checkout, booking or
 * price list, or a price (not an amount in thousands or millions). A link counts by its text wherever it goes (the
 * control is on this page); by its path, a cart's or checkout's anywhere, a price list's only on this site. Undefined when it shows none: the site then makes no distance
 * contracts the checks can see. What a comparison table says of another company's offer is not this site's, and an offer
 * that costs nothing is no sale.
 */
export async function salesSign(served: string, linked: Link[], home: string) {
  const html = await withoutOthersOffers(served, home)
  const links = html === served ? linked : await linksOf(html, home)
  const { nodes } = await jsonLdNodes(html)
  if (nodesOfType(nodes, OFFERS).some(node => !isFree(node))) return 'Product or Offer JSON-LD'
  const label = (text: string) => text.length <= MAX_LABEL && (SHOP.test(text) || PRICE_LIST_LABEL.test(text.trim()))
  const site = siteOf(new URL(home).hostname)
  const ours = (href: string) => {
    try {
      return siteOf(new URL(href).hostname) === site
    } catch {
      return false
    }
  }
  const shop = links.find(link => label(link.text.toLowerCase()) || shopPath(pathOf(link.href), ours(link.href)))
  if (shop) return `a link to "${shop.text || pathOf(shop.href)}"`
  const text = await visibleText(html)
  // only a currency written first can have a scale after the amount: "29 € k objednávke" is a price
  const figure = (found: RegExpExecArray) => /^\D/.test(found[0]) && SCALE.test(text.slice(found.index + found[0].length))
  const price = [...text.matchAll(new RegExp(PRICE, `g${PRICE.flags}`))].find(found => !figure(found))?.[0]
  if (price) return `the price "${price.trim()}"`
}

/** Links to the terms name neither the privacy policy nor the cookies. */
export const NOT_TERMS = new RegExp(
  `${Object.values(PRIVACY)
    .map(pattern => pattern.source)
    .join('|')}|cookie`,
)

/** "for businesses only", "ausschließlich an Unternehmer", "len pre podnikateľov", "pouze pro podnikatele". The text is lowercased. */
const ONLY_BUSINESS = [
  /(?<!\p{L})(?:for|to|with|by) (?:businesses|companies|business customers|business users|traders) only(?!\p{L})/u,
  /(?<!\p{L})(?:only|exclusively|solely) (?:for|to|with|by) (?:businesses|companies|business customers|business users|traders)(?!\p{L})/u,
  /(?<!\p{L})(?:ausschließlich|nur) (?:an|für|gegenüber|mit) (?:unternehme[rn]|unternehmern|gewerbetreibende|geschäftskunden|firmenkunden|gewerbekunden)/u,
  /(?<!\p{L})(?:len|iba|výlučne|výhradne) (?:pre |s |so )?(?:podnikateľ|firmy|firmám|živnostník)/u,
  /(?<!\p{L})(?:jen|pouze|výhradně|výlučně) (?:pro |s |se )?(?:podnikatel|firmy|firmám|živnostník)/u,
]
/** What the sentence must be about: the whole offer, or the terms of it. */
const OFFER =
  /(?<!\p{L})(?:plans?|products|services|goods|shop|store|offers?|sell|sales|software|platform|app|terms|angebot|produkte|waren|shop|online-?shop|leistungen|verkauf|verkaufen|plattform|bedingungen|agb|verträge|ponuka|tovar|služby|produkty|plány|e-?shop|obchod|predaj|predávame|aplikácia|podmienky|zmluvy|nabídka|zboží|obchod|prodej|prodáváme|aplikace|podmínky|smlouvy)(?!\p{L})/u
/** One thing for businesses in a shop that is everybody's: a discount, paying by invoice, a delivery, a clause of the terms. */
const ONE_THING =
  /discount|invoice|payment|deliver|shipping|warrant|clause|section|paragraph|rabatt|rechnung|zahlung|versand|lieferung|gewährleistung|ziffer|absatz|abschnitt|§|zľav|faktúr|platb|doprav|záruk|odsek|článk|slev|faktur|záruč|odstav/u
/** German terms name the law's own definition of a business (§ 14 BGB), which is no clause of theirs. */
const DEFINITION = /§+\s?(?:13|14|310)(?:\s?abs\S*\s?\d)?\s?(?:des\s)?bgb/gu
/** A consumer's right to withdraw, told as one the reader has: whoever tells it sells to consumers too. */
const TO_CONSUMERS =
  /(?:you|consumers?|the consumer) (?:have|has) (?:the|a) (?:legal |statutory )?right to (?:cancel|withdraw)|haben (?:sie )?das recht, (?:binnen|innerhalb)|verbrauchern? steht ein|haben verbraucher ein|(?:máte|spotrebiteľ má|má spotrebiteľ|kupujúci má) právo (?:\S+ ){0,6}odstúpiť|(?:máte|spotřebitel má|má spotřebitel|kupující má) právo (?:\S+ ){0,6}odstoupit/u
/** The same as a link: withdrawal instructions, returns. */
const WITHDRAWAL_LINK = /widerruf|right of withdrawal|withdrawal|returns|rückgabe|odstúpen|vrátenie|odstoupen|vrácení/u

/** The sentence that says the whole offer is for businesses only; undefined when none does, or `text` also tells consumers of their right to withdraw. */
export function businessOnly(text: string) {
  if (TO_CONSUMERS.test(text.toLowerCase())) return undefined
  return text.split(/(?<=[.!?])\s/).find(sentence => {
    const said = sentence.toLowerCase().replace(DEFINITION, '')
    return ONLY_BUSINESS.some(words => words.test(said)) && OFFER.test(said) && !ONE_THING.test(said)
  })
}

/** Longer than this, a quoted sentence is cut. */
const MAX_QUOTE = 160

/**
 * Whether a site that sells says it sells to businesses only, on its home page or in the terms it links, with the
 * sentence: consumer law then asks nothing of it. Read as such only when nothing on them speaks to consumers of
 * withdrawing. Undefined when the site doesn't say it, in the languages read (en, de, sk, cs).
 */
export async function sellsToBusinessesOnly(html: string, links: Link[], home: string) {
  if (links.some(link => WITHDRAWAL_LINK.test(link.text.toLowerCase()))) return undefined
  // any link that may lead to terms, by its text in any language or by its path: more read is only more care
  const named = (link: Link) => Object.values(TERMS).some(words => words.test(link.text)) || TERMS_HREF.test(pathOf(link.href))
  const terms = [...new Set(links.filter(link => named(link) && !NOT_TERMS.test(link.text)).map(link => link.href))]
  const baseline = await baselineOf(home)
  const pages = await Promise.all(terms.slice(0, 6).map(url => readLegalPage(url, baseline)))
  const texts = [await visibleText(html), ...pages.flatMap(page => ('text' in page ? [page.text] : []))]
  // one of them speaking to consumers is enough: a shop may keep separate terms for businesses
  if (texts.some(text => TO_CONSUMERS.test(text.toLowerCase()))) return undefined
  const said = texts.map(businessOnly).find(sentence => sentence)
  return said && (said.length > MAX_QUOTE ? `${said.slice(0, MAX_QUOTE).trimEnd()}…` : said)
}
