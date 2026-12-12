import { type Link, pathOf } from 'just-standards/sdk/links'
import { jsonLdNodes, nodesOfType, visibleText } from 'just-standards/sdk/text'

/**
 * A link to a cart, checkout, booking or price list, by its text or path: košík, Warenkorb, checkout, Rezervovať, book
 * now, Preise, cenník. Short words stand alone ("shop", not "shopping"; "book", not "bookmark"); stems of verbs and
 * nouns ("rezerv", "bestell", "objedn") take any ending. A site that shows one deals with customers through it.
 */
const SHOP =
  /(?<!\p{L})(?:(?:cart|basket|checkout|košík|kosik|warenkorb|kasse|panier|carrito|carrello|koszyk|kosár|winkelwagen|varukorg|indkøbskurv|ostoskori|book(?:ing)?|buy|shop|e-?shop|pricing|preise|cenník|ceník|cennik|tarife?)(?!\p{L})|(?:pokladň|pokladna|rezerv|reservier|réserv|reserva|bestell|objedn|kúpiť|koupit|kaufen|acheter|comprar|comprare))/u
/** Longer than this, a link's text is a sentence or an image's description, not a shop's control. */
const MAX_LABEL = 40
/** Longer than this, a path segment is an article's slug ("preise-und-auszeichnungen"), not a shop's route. */
const MAX_SEGMENT = 20

/** A path with a short segment that starts with a shop's word: `/kosik`, `/warenkorb`, `/checkout/cart`, `/pricing`. */
const shopPath = (path: string) =>
  path
    .toLowerCase()
    .split('/')
    .some(segment => segment.length <= MAX_SEGMENT && SHOP.exec(segment)?.index === 0)
/** An amount with its currency, either side: 29 €, €29, 1 290 Kč, 9,90 EUR, 4990 Ft, 99 zł, 199 kr, £5. */
const PRICE =
  /(?:[€£$]|(?<!\p{L})(?:eur|czk|huf|pln|dkk|sek|nok|chf|ron|gbp))\s?\d|\d(?:[\d\s.,]*\d)?\s?(?:[€£$]|(?:eur|kč|czk|ft|huf|zł|pln|kr|dkk|sek|nok|chf|lei|ron|gbp)(?!\p{L}))/iu
const OFFERS = ['Product', 'ProductGroup', 'Offer', 'AggregateOffer']

/**
 * Whether the home page sells, and how it shows: Product/Offer JSON-LD, a link to a cart, checkout, booking or price
 * list, or a price. Undefined when it shows none: the site then makes no distance contracts the checks can see.
 */
export async function salesSign(html: string, links: Link[]) {
  const { nodes } = await jsonLdNodes(html)
  if (nodesOfType(nodes, OFFERS).length) return 'Product or Offer JSON-LD'
  const shop = links.find(link => (link.text.length <= MAX_LABEL && SHOP.test(link.text.toLowerCase())) || shopPath(pathOf(link.href)))
  if (shop) return `a link to "${shop.text || pathOf(shop.href)}"`
  const price = (await visibleText(html)).match(PRICE)?.[0]
  if (price) return `the price "${price.trim()}"`
}
