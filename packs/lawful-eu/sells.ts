import { type Link, pathOf } from 'just-standards/sdk/links'
import { jsonLdNodes, nodesOfType, visibleText } from 'just-standards/sdk/text'

/**
 * A link to a cart, checkout, booking or price list, by its text or path: košík, Warenkorb, checkout, Rezervovať, book
 * now, Preise, cenník. A site that shows one deals with customers through it.
 */
const SHOP =
  /(?<!\p{L})(?:cart|basket|checkout|košík|kosik|pokladň|pokladna|warenkorb|kasse|panier|carrito|carrello|koszyk|kosár|winkelwagen|varukorg|indkøbskurv|ostoskori|book(?:ing)?|rezerv|reservier|réserv|reserv|bestell|objedn|buy|kúpiť|koupit|kaufen|acheter|comprar|comprare|shop|e-?shop|pricing|preise|cenník|ceník|cennik|tarif)/u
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
  const shop = links.find(link => SHOP.test(link.text.toLowerCase()) || SHOP.test(pathOf(link.href).toLowerCase()))
  if (shop) return `a link to "${shop.text || pathOf(shop.href)}"`
  const price = (await visibleText(html)).match(PRICE)?.[0]
  if (price) return `the price "${price.trim()}"`
}
