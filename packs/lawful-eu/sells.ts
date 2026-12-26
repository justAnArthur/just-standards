import { siteOf } from 'just-standards/sdk'
import { type Link, linksOf, pathOf } from 'just-standards/sdk/links'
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
/** An amount with its currency, either side: 29 €, €29, 1 290 Kč, 9,90 EUR, 4990 Ft, 99 zł, 199 kr, £5. Of a longer run of digits, its end. */
const PRICE =
  /(?:[€£$]|(?<!\p{L})(?:eur|czk|huf|pln|dkk|sek|nok|chf|ron|gbp))\s?\d|\d(?:[\d\s.,]{0,30}\d)?\s?(?:[€£$]|(?:eur|kč|czk|ft|huf|zł|pln|kr|dkk|sek|nok|chf|lei|ron|gbp)(?!\p{L}))/iu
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

/** A price as JSON-LD writes it, by all its digits: "9,00", "0 €" and "0 - 49" too; undefined when it has none. */
function amount(price: unknown) {
  // only whether it is zero counts, so separators don't matter
  const digits = typeof price === 'number' || typeof price === 'string' ? String(price).replace(/\D/g, '') : ''
  return digits ? Number(digits) : undefined
}

/**
 * Whether a node says it costs nothing: it names a price, itself or in its offers and price specifications, and each is
 * zero. What is free is no sale the checks go by. (A free account for a consumer's personal data can be a contract the
 * directive covers too, Art. 3(1a): the served page doesn't show it.)
 */
function isFree(node: JsonLdNode, nodes: JsonLdNode[]) {
  const amounts: (number | undefined)[] = []
  const seen = new Set<unknown>()
  const read = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(read)
    if (!value || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    const part = value as JsonLdNode
    // a reference to an offer written elsewhere on the page
    if (!part['@type'] && part['@id']) return read(nodes.find(other => other['@id'] === part['@id']))
    // a lowest price of 0 says only that something is free
    for (const key of ['price', 'highPrice', 'maxPrice']) if (part[key] !== undefined) amounts.push(amount(part[key]))
    read(part.offers)
    read(part.priceSpecification)
  }
  read(node)
  return amounts.length > 0 && amounts.every(value => value === 0)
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
  if (nodesOfType(nodes, OFFERS).some(node => !isFree(node, nodes))) return 'Product or Offer JSON-LD'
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
  const price = [...text.matchAll(new RegExp(PRICE, `g${PRICE.flags}`))].find(found => !figure(found))
  if (!price) return undefined
  // a currency written first is found with one digit: quoted with the rest of its amount
  const rest = /^\D/.test(price[0]) ? /^(?:[\d.,]*\d)?(?: \d{3}(?!\d))*(?:[.,]\d+)?/.exec(text.slice(price.index + price[0].length))?.[0] : ''
  return `the price "${price[0].trim()}${rest}"`
}
