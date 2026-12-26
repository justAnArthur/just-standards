import { type Context, decode, type Outcome, pathOf, streamed } from 'just-standards/sdk'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { hostOf, linksOf, type PageProblem, pagesFound } from 'just-standards/sdk/links'
import { AMOUNT } from 'just-standards/sdk/money'
import { homePage, short, some } from 'just-standards/sdk/site'
import { type JsonLdNode, jsonLdNodes, nodesOfType } from 'just-standards/sdk/text'
import { ownText } from '../../own-text.ts'
import { answered, isRecord, read } from '../../read.ts'

/** A price list, as the whole label of a link: "Preise" alone, never "Preise & Auszeichnungen" (prizes and awards). */
const PRICE_LABEL =
  /^(?:(?:our|see|view|room|unsere|naše|nos|i nostri)\s)?(?:pricing|prices|price list|plans(?: (?:&|and) pricing)?|pricing (?:&|and) plans|rates|preise|preisliste|cenník|ceny|ceník|cennik|árak|árlista|tarifs|nos tarifs|precios|tarifas|prezzi|listino(?: prezzi)?|preços|prijzen|tarieven|priser|prisliste|prislista|hinnat|hinnasto|verð|verðskrá|prețuri)$/iu
const PRICE_PATH =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pricing|prices|price-list|preise|preisliste|cennik|cenik|ceny|tarifs|precios|tarifas|prezzi|prijzen|priser)(?:\.html?|\.php)?\/?$/i
/** Currencies the shared amount doesn't read. */
const OTHER_AMOUNT =
  /[¥₹₩₽₺₴₪]\s?\d|\d\s?[¥₹₩₽₺₴₪]|\d\s?(?:usd|aud|cad|jpy|inr|zar|isk|try|uah|円|元)(?![\p{L}])|(?:usd|aud|cad|jpy|inr|zar|isk|try|uah|rs\.?)\s?\d/iu
/** The same with the currency in words, and the dash that stands for no cents: 120 euros, 1 290,- Kč, 750,-. */
const WORDED_AMOUNT =
  /\d\s?(?:euros?|eur[aáo]|z[łl]o?t\p{L}{0,4}|zł|forint\p{L}{0,3}|kor[uú]n\p{L}{0,2}|kron(?:or|er)|franken|francs|pounds|dollars|lei)(?!\p{L})|\d\s?[.,]\s?(?:--?|–|—)/iu
/** A number that may be a price without its currency ("Room 120 / night"): no year, no part of a phone number. */
const PLAIN_NUMBER = /(?<![\d+./-]\s?)(?!(?:19|20)\d\d(?!\d))\d{2,5}(?!\s?[\d/-]|\p{L})/u
/** A price list that says its prices are asked for or agreed. */
const ON_REQUEST =
  /on request|upon request|request a quote|get a quote|contact sales|custom pricing|auf anfrage|na vyžiadanie|na dopyt|na požiadanie|cenov[áúé] ponuk|dohodou|na vyžádání|na dotaz|na zapytanie|wycen[ay]|sur (?:demande|devis)|bajo (?:petición|consulta)|su richiesta|sob consulta|op aanvraag|efter aftale|på förfrågan|egyedi ajánlat|la cerere/iu
/** A price only the page's scripts hold. */
const SCRIPTED_PRICE = /"(?:price|unit_?amount|monthly_?price|price_?monthly)"\s{0,5}:\s{0,5}"?(\d[\d.]{0,9})/gi

const OFFERS = ['Offer', 'AggregateOffer']

const ALL_AMOUNTS = new RegExp(AMOUNT, `g${AMOUNT.flags}`)
/** Whether a text names a price: an empty cart's `0,00 €` is none. */
const hasAmount = (text: string) =>
  // a currency written first is found with one digit: read on to the end of its amount
  [...text.matchAll(ALL_AMOUNTS)].some(found => /[1-9]/.test(found[0] + (/^[\d.,]{1,12}/.exec(text.slice(found.index + found[0].length))?.[0] ?? ''))) ||
  OTHER_AMOUNT.test(text) ||
  WORDED_AMOUNT.test(text)

/** The number a price in the data says: `1290`, "1290.00", "1 290,00". */
export function numberOf(price: unknown): number | undefined {
  if (typeof price === 'number') return price
  if (typeof price !== 'string') return undefined
  const text = price.replace(/[^\d.,]/g, '')
  if (!/\d/.test(text)) return undefined
  const decimals = /[.,](\d{1,2})$/.exec(text)
  const whole = (decimals ? text.slice(0, decimals.index) : text).replace(/\D/g, '')
  return Number(`${whole || '0'}.${decimals?.[1] ?? '0'}`)
}

/** Whether `text` writes the number, in any of a price's spellings: 1290, "1 290", "1.290,00", "1290,-", and 9 with a raised 99. */
export function writes(text: string, value: number) {
  const [whole = '0', cents = '00'] = value.toFixed(2).split('.')
  const grouped = whole.replace(/\B(?=(?:\d{3})+$)/g, String.raw`[\s.,'’]?`)
  const decimals = cents === '00' ? String.raw`(?:[.,]\s?(?:0{1,2}|-|–))?` : String.raw`[\s.,]{0,2}${cents.endsWith('0') ? `${cents[0]}0?` : cents}`
  return new RegExp(`(?<!\\d|\\d[.,])${grouped}${decimals}(?![\\d]|[.,]\\d)`, 'u').test(text)
}

/** All text of a page's markup, hidden parts included (a price behind a monthly/yearly switch), without scripts and styles. */
async function writtenText(html: string) {
  const parts: string[] = []
  let skipped = false
  await new HTMLRewriter()
    .on('script, style', {
      element(element) {
        skipped = true
        element.onEndTag(() => void (skipped = false))
      },
    })
    .on('td, th, li, p, div, br, dd, dt, h1, h2, h3, h4', { element: () => void parts.push(' ') })
    .onDocument({ text: chunk => void (skipped || parts.push(chunk.text)) })
    .transform(new Response(html))
    .text()
  return decode(parts.join('')).replace(/[\s\u00a0\u202f]+/g, ' ')
}

interface Priced {
  name: string
  price: unknown
  currency: unknown
}

/** The offers of the page's data that name a price, each with its currency, written on the offer or its price specification. */
export function pricedOffers(nodes: JsonLdNode[]): Priced[] {
  return nodesOfType(nodes, OFFERS).flatMap(offer => {
    const specifications = [offer.priceSpecification].flat().filter(isRecord)
    const holder = [offer, ...specifications].find(node => node.price !== undefined || node.lowPrice !== undefined)
    if (!holder) return []
    const currency = holder.priceCurrency ?? offer.priceCurrency ?? specifications.find(node => node.priceCurrency)?.priceCurrency
    return [{ name: typeof offer.name === 'string' ? offer.name : 'an offer', price: holder.price ?? holder.lowPrice, currency }]
  })
}

/** The prices a page's scripts hold, its JSON-LD aside. */
async function scriptedPrices(html: string) {
  const parts: string[] = []
  let data = false
  await new HTMLRewriter()
    .on('script', {
      element: element => void (data = /ld\+json/i.test(element.getAttribute('type') ?? '')),
      text: chunk => void (data || parts.push(chunk.text)),
    })
    .transform(new Response(html))
    .text()
  return [...parts.join('').matchAll(SCRIPTED_PRICE)]
    .slice(0, 50)
    .map(([, price]) => Number(price))
    .filter(price => price > 0)
}

/** What the data of a page's offers says wrongly (a price without a currency), and the prices it names that weren't found on the page. */
export async function offerFaults(html: string) {
  const offers = pricedOffers((await jsonLdNodes(html)).nodes)
  const wrong: string[] = []
  const unseen: string[] = []
  const written = offers.length ? await writtenText(html) : ''
  for (const { name, price, currency } of offers) {
    const value = numberOf(price)
    if (value === undefined) wrong.push(`for ${short(name)}, search engines are given the price "${short(String(price), 30)}", which is no number`)
    // what is free is said in words
    else if (value === 0) continue
    else if (typeof currency !== 'string' || !currency.trim())
      wrong.push(`for ${short(name)}, search engines are given the price ${String(price)} without a currency`)
    else if (!/^[A-Z]{3}$/i.test(currency.trim()))
      wrong.push(`for ${short(name)}, the currency search engines are given is "${short(currency, 20)}": they read only its three letters, such as EUR`)
    else if (!writes(written, value)) unseen.push(`for ${short(name)}, search engines are given the price ${String(price)} ${currency}`)
  }
  return { offers: offers.length, wrong, unseen }
}

/**
 * A site that links a price list has amounts an agent can read there, in the HTML as served; and what its offers say as
 * data has a currency. A price on request is an answer too. What code can't see for certain goes to a person: prices in
 * pictures, and a price of the data that wasn't found on the page.
 */
export default async function prices(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const home = response.url || (ctx.asset.url as string)
  const html = streamed(await response.text())
  const link = (await linksOf(html, home)).find(
    ({ href, text }) => hostOf(href) === hostOf(home) && (PRICE_LABEL.test(text.trim()) || PRICE_PATH.test(new URL(href).pathname)),
  )
  const problems: PageProblem[] = []
  const unsure: string[] = []
  const hold = (url: string, said: string) => problems.push({ page: { url }, said: `${pathOf(url)}: ${said}` })
  const readOffers = async (url: string, page: string) => {
    const { offers, wrong, unseen } = await offerFaults(page)
    for (const said of wrong) hold(url, said)
    unsure.push(...unseen.map(said => `${pathOf(url)}: ${said}, which wasn't found on the page`))
    return offers
  }
  const settled = (pass: Outcome): Outcome => {
    if (problems.length)
      return {
        state: 'fail',
        evidence: some(
          problems.map(({ said }) => said),
          4,
        ),
        ...pagesFound(problems),
      }
    if (unsure.length) return { state: 'manual', evidence: `a person should look: ${some(unsure, 3)}` }
    return pass
  }

  const offers = await readOffers(home, html)
  if (!link)
    return settled(
      offers
        ? { state: 'pass', evidence: `the ${offers} prices the home page gives search engines have a currency and are on the page` }
        : { state: 'na', evidence: 'the home page links no price list' },
    )

  const path = pathOf(link.href)
  const page = link.href === home ? { url: home, final: home, status: 200, type: 'text/html', headers: response.headers, body: html } : await read(link.href)
  if (!answered(page) || page.status !== 200) {
    const reason = answered(page) ? (page.status === 401 || page.status === 403 ? ('refused' as const) : ('unavailable' as const)) : page.reason
    return settled({
      state: 'error',
      ...(reason ? { reason } : {}),
      evidence: `the price list ${path} couldn't be read (${answered(page) ? `it answered ${page.status}` : page.problem})`,
    })
  }
  if (!/html/.test(page.type))
    return settled({
      state: 'manual',
      evidence: `the price list ${path} is ${/pdf/.test(page.type) ? 'a PDF' : 'a file, not a page'}: look whether its prices can be selected as text, and are on a page too`,
    })
  const body = streamed(page.body)
  if (body !== html) await readOffers(page.final, body)
  const own = await ownText(body)
  if (hasAmount(own)) return settled({ state: 'pass', evidence: `the prices on ${path} are text that AI assistants can read` })
  if (/<script\b/i.test(body) && (await rendersInBrowser(body))) {
    hold(page.final, 'the page is empty until its scripts run, and many AI assistants run none, so they find no prices')
    return settled({ state: 'na', evidence: '' })
  }
  const scripted = await scriptedPrices(body)
  const written = await writtenText(body)
  // a price in a panel that opens, or in a spelling not known here: it is there, for a person to judge
  const somewhere = hasAmount(written) || PLAIN_NUMBER.test(own) || scripted.some(price => writes(written, price))
  if (scripted.length && !somewhere && !ON_REQUEST.test(own))
    hold(page.final, "its prices are only in the page's scripts, which many AI assistants don't run, and not in its text")
  else if (somewhere || !ON_REQUEST.test(own))
    unsure.push(`${path}: no price was found in the text visitors see at first; it may be in a picture, or in a part that opens`)
  return settled({ state: 'pass', evidence: `${path} says that prices are on request` })
}
