import { baselineOf, readLegalPage } from 'just-standards/sdk/legal'
import { type Link, pathOf, PRIVACY, TERMS, TERMS_HREF } from 'just-standards/sdk/links'
import { visibleText } from 'just-standards/sdk/text'

/** Links to the terms name neither the privacy policy nor the cookies. */
export const NOT_TERMS = new RegExp(
  `${Object.values(PRIVACY)
    .map(pattern => pattern.source)
    .join('|')}|cookie`,
)

/**
 * The plain statements that a site's whole offer is for businesses only, per language, on lowercased text: "our plans are
 * for businesses only", "unser Angebot richtet sich ausschließlich an Unternehmer", "predávame len podnikateľom". Each is
 * a whole claim with its subject and its verb, never the words "only" and "businesses" near each other: a plan, a
 * discount, a clause or a "not only" for businesses is part of an offer for everybody.
 */
const STATEMENTS = (() => {
  const en = '(?:businesses|companies|business (?:customers|users|clients)|traders)'
  const de = '(?:unternehmern?|unternehmen|gewerbetreibenden?|gewerbliche kunden|geschäftskunden|gewerbekunden|firmenkunden)'
  const sk = '(?:podnikateľ(?:ov|om|ské subjekty)?|firm(?:y|ám|ách)|živnostník(?:ov|om))'
  const cs = '(?:podnikatel(?:e|ům|ské subjekty)?|firm(?:y|ám)|živnostník(?:y|ům))'
  return [
    `(?:our|all|the|these|and) (?:[\\p{L}-]+ ){0,3}?(?:plans|products|services|goods|offers?|shop|store|platform|software|app|terms(?: and conditions)?) (?:is|are|apply|applies) (?:available |intended |offered |sold )?(?:(?:only|solely|exclusively) (?:available |intended |offered |sold )?(?:for|to) ${en}|(?:for|to) ${en} only)`,
    `we (?:only|solely|exclusively) (?:sell|supply|contract) (?:to|with) ${en}|we (?:sell|supply|contract) (?:only|solely|exclusively) (?:to|with) ${en}|we (?:do not|don['’]t) (?:sell|supply) to (?:consumers|private (?:customers|individuals))`,
    `(?:unser|das|dieses) (?:[\\p{L}-]+ ){0,2}?(?:angebot|online-?shop|shop|sortiment) richtet sich (?:ausschließlich|nur) an ${de}`,
    `(?:wir (?:ver)?(?:kaufen|liefern)|(?:der|unser) verkauf erfolgt|(?:unsere|alle) lieferungen und leistungen erfolgen) (?:ausschließlich|nur) an ${de}|wir (?:ver)?(?:kaufen|liefern) nicht an (?:verbraucher|privat)`,
    `(?:diese|unsere) (?:agb|(?:allgemeinen )?(?:geschäfts|verkaufs|nutzungs)bedingungen) gelten (?:ausschließlich|nur) (?:gegenüber|für) ${de}`,
    `(?:plány|produkty|služby|ponuka|tovar|e-?shop|aplikácia|podmienky) (?:je|sú|platia|platí) (?:určen(?:é|á|ý) )?(?:len|iba|výlučne|výhradne) (?:pre )?${sk}`,
    `(?:predávame|dodávame) (?:tovar |produkty )?(?:len|iba|výlučne|výhradne) ${sk}|nepredávame (?:spotrebiteľom|súkromným osobám)`,
    `(?:plány|produkty|služby|nabídka|zboží|e-?shop|aplikace|podmínky) (?:je|jsou|platí) (?:určen(?:y|a|é|o)? )?(?:jen|pouze|výhradně|výlučně) (?:pro )?${cs}`,
    `(?:prodáváme|dodáváme) (?:zboží |produkty )?(?:jen|pouze|výhradně|výlučně) ${cs}|neprodáváme (?:spotřebitelům|soukromým osobám)`,
  ].map(words => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u'))
})()
/** What makes the statement one about a part of the offer, or of the terms, in it or in the few words before it. */
const BEFORE = 30
const PART = /wholesale|großhandel|veľkoobchod|velkoobchod|folgende|following|b2b/u
/** What follows and takes the claim back: "…, but also for families", or the question mark of a FAQ. */
const TAKEN_BACK = /^[^.!?]*(?:\?|but also|as well as|sondern auch|aber auch|ale aj|ale i |ale také)/u

const CONSUMER = /consumer|verbraucher|spotrebiteľ|spotřebitel/u
const WITHDRAW = /withdraw|cancel|widerruf|odstúpi|odstúpen|odstoupi|odstoupen/u
/** "you have the right to withdraw from the contract", said to the reader. */
const YOUR_RIGHT = /(?:you have|sie haben|máte)[^.!?]{0,80}(?:right to (?:withdraw|cancel)|recht[^.!?]{0,80}widerruf|právo[^.!?]{0,80}(?:odstúpi|odstoupi))/u
/** Taking back a consent to cookies or a newsletter, which any site offers. */
const CONSENT = /consent|einwilligung|cookie|newsletter|súhlas|souhlas/u
/** The right denied: "Verbrauchern steht kein Widerrufsrecht zu". */
const DENIED = /(?<!\p{L})(?:no|not|kein\p{L}*|nicht|nemá\p{L}*|neposkyt\p{L}*)(?!\p{L})/u
/** The same as a link's text: withdrawal instructions, returns. */
const WITHDRAWAL_LINK = /widerruf|withdrawal|returns|rückgabe|odstúpen|vrátenie|odstoupen|vrácení/u

const sentences = (text: string) => text.toLowerCase().split(/(?<=[.!?])\s/)

/** Whether a text tells consumers of a right to withdraw from the contract: whoever tells it sells to them too. */
export const speaksToConsumers = (text: string) =>
  sentences(text).some(said => ((CONSUMER.test(said) && WITHDRAW.test(said)) || YOUR_RIGHT.test(said)) && !CONSENT.test(said) && !DENIED.test(said))

/** The words that say the whole offer is for businesses only, as written; undefined when `text` has none. */
export function businessesOnly(text: string) {
  // lowercasing can change a text's length (İ), and the quote is cut by place
  const lower = text.toLowerCase()
  const source = lower.length === text.length ? text : lower
  for (const statement of STATEMENTS) {
    const found = statement.exec(lower)
    if (
      !found ||
      PART.test(lower.slice(Math.max(0, found.index - BEFORE), found.index + found[0].length)) ||
      TAKEN_BACK.test(lower.slice(found.index + found[0].length))
    )
      continue
    return source.slice(found.index, found.index + found[0].length)
  }
}

/** The most terms pages read for it. */
const MAX_TERMS = 6

/**
 * Whether a site that sells says it sells to businesses only, on its home page or in the terms it links, in its own
 * words: consumer law then asks nothing of it. Undefined when it doesn't say so in the languages read (en, de, sk, cs),
 * when anything there speaks to consumers of withdrawing, or when terms it links couldn't be read: a shop may keep
 * separate terms for businesses, and a fault excused by half of them would be missed.
 */
export async function sellsToBusinessesOnly(html: string, links: Link[], home: string) {
  if (links.some(({ text }) => WITHDRAWAL_LINK.test(text.toLowerCase()) && !CONSENT.test(text.toLowerCase()))) return undefined
  // any link that may lead to terms, by its text in any language or by its path: more read is only more care
  const named = (link: Link) => Object.values(TERMS).some(words => words.test(link.text)) || TERMS_HREF.test(pathOf(link.href))
  const terms = [...new Set(links.filter(link => named(link) && !NOT_TERMS.test(link.text)).map(link => link.href))]
  if (terms.length > MAX_TERMS) return undefined
  const baseline = await baselineOf(home)
  const texts = [await visibleText(html)]
  for (const page of await Promise.all(terms.map(url => readLegalPage(url, baseline)))) {
    if (!('text' in page)) return undefined
    texts.push(page.text)
  }
  if (texts.some(speaksToConsumers)) return undefined
  return texts.map(businessesOnly).find(said => said)
}
