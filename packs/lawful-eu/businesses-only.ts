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
 * The plain statements that a site's whole offer is for businesses only, per language, on a lowercased sentence. Each is
 * the sentence from its first word: its subject is the offer (never a discount, one plan, a clause), and after the
 * businesses it ends or explains who they are. A wording that isn't listed is not understood, which leaves the checks
 * asking as before; a shop for everybody must never be read as one for businesses.
 */
const STATEMENTS = (() => {
  const list = (item: string, and: string) => `${item}(?:(?:,| ${and}) ${item})*`
  const en = '(?:businesses|companies|business (?:customers|users|clients)|traders)'
  const de = '(?:unternehmern?|unternehmen|gewerbetreibenden?|gewerbliche kunden|geschäftskunden|gewerbekunden|firmenkunden)'
  const sk = '(?:podnikateľ(?:ov|om)|podnikateľské subjekty|firm(?:y|ám)|živnostník(?:ov|om))'
  const cs = '(?:podnikatel(?:e|ům)|podnikatelské subjekty|firm(?:y|ám)|živnostník(?:y|ům))'
  const offerEn = '(?:the |our |all |all our )?(?:paid |signed-in )?(?:plans|products|services|goods|offer|shop|store|platform|software|app)'
  const offerSk = '(?:naše |všetky |všetky naše )?(?:platené )?(?:plány|produkty|služby|ponuka|tovar|e-?shop|platforma|aplikácia(?: po prihlásení)?)'
  const offerCs = '(?:naše |všechny |všechny naše )?(?:placené )?(?:plány|produkty|služby|nabídka|zboží|e-?shop|platforma|aplikace(?: po přihlášení)?)'
  const meant = '(?:available |intended |offered |sold )?'
  const ends = [
    [
      `${list(offerEn, 'and')} (?:is|are) (?:(?:only|solely|exclusively) ${meant}(?:for|to) ${en}|${meant}(?:(?:only|solely|exclusively) (?:for|to) ${en}|(?:for|to) ${en} only))`,
      `we (?:(?:only|solely|exclusively) sell|sell (?:only|solely|exclusively)) to ${en}`,
      "we (?:do not|don['’]t) sell to (?:consumers|private (?:customers|individuals))",
    ],
    [
      `unser (?:gesamtes )?(?:angebot|online-?shop|shop|sortiment) richtet sich (?:ausschließlich|nur) an ${de}`,
      `(?:wir verkaufen|(?:der|unser) verkauf erfolgt|(?:unsere|alle) lieferungen und leistungen erfolgen) (?:ausschließlich|nur) an ${de}`,
      'wir verkaufen nicht an (?:verbraucher|privatkunden|privatpersonen)',
    ],
    [
      `${list(offerSk, 'a')} (?:je|sú) (?:určen(?:é|á|ý) )?(?:len|iba|výlučne|výhradne) pre ${sk}`,
      `predávame (?:len|iba|výlučne|výhradne) ${sk}`,
      'nepredávame (?:spotrebiteľom|súkromným osobám)',
    ],
    [
      `${list(offerCs, 'a')} (?:je|jsou) (?:určen(?:y|a|é|o)? )?(?:jen|pouze|výhradně|výlučně) pro ${cs}`,
      `prodáváme (?:jen|pouze|výhradně|výlučně) ${cs}`,
      'neprodáváme (?:spotřebitelům|soukromým osobám)',
    ],
  ].flat()
  const who = '(?:such as|as defined|within the meaning|for example|im sinne|gemäß|zum beispiel|napríklad|v zmysle|například|ve smyslu)'
  return new RegExp(`^(?:${ends.join('|')})(?:,? ${who} (?<who>[^?]+)| \\((?<note>[^?]+)\\))?[.!]?$`, 'u')
})()
/** Someone who is no business, named where the statement explains who the businesses are. */
const ANYONE_ELSE = /consumer|individual|famil|famíli|household|privat|súkrom|soukrom|domácnos|verbraucher|haushalt|spotreb|spotřeb/u

const CONSUMER = /consumer|verbraucher|spotrebiteľ|spotřebitel|kupujúc|kupujíc/u
const TAKE_BACK = /withdraw|cancel|return|widerruf|zurückgeb|zurücksend|odstúp|odstoup|vráti|vráten|vrátit|vrácen/u
/** The time the law gives a consumer: "within 14 days", "binnen vierzehn Tagen", "do 14 dní". */
const FORTNIGHT = /(?:14|fourteen|vierzehn|štrnástich|čtrnácti)[ -](?:calendar |kalendárnych |kalendářních )?(?:day|tag|täg|dn)/u
/** "you have the right to withdraw from the contract", said to the reader. */
const YOUR_RIGHT = /(?:you have|sie haben|máte)[^.!?]{0,80}(?:right to (?:withdraw|cancel)|recht[^.!?]{0,80}widerruf|právo[^.!?]{0,80}(?:odstúpi|odstoupi))/u
/** Taking back a consent to cookies or a newsletter, which any site offers. */
const CONSENT = /consent|einwilligung|cookie|newsletter|súhlas|souhlas/u
/** The right itself denied: "Verbrauchern steht kein Widerrufsrecht zu". */
const DENIED = /kein (?:\S+ )?widerrufsrecht|no (?:\S+ )?right (?:to|of) (?:withdraw|cancel)|nemá(?:te)? právo|not have (?:a|the) (?:\S+ )?right/u
/** The same as a link's text: withdrawal instructions, returns. */
const WITHDRAWAL_LINK = /widerruf|withdrawal|returns|rückgabe|odstúpen|vrátenie|odstoupen|vrácení/u

const BLOCK =
  'address, article, blockquote, br, caption, dd, div, dt, figcaption, footer, h1, h2, h3, h4, h5, h6, header, li, main, nav, p, section, summary, table, td, th, tr'

/** The sentences a page shows, each within its own block: a heading or a menu before a sentence is no part of it. */
async function sentences(html: string) {
  const marked = new HTMLRewriter()
    .on(BLOCK, {
      element(element) {
        element.before('¶')
        element.after('¶')
      },
    })
    .transform(new Response(html))
  return (await visibleText(await marked.text())).split(/\s*¶\s*|(?<=[.!?])\s+(?=[\p{Lu}\d])/u).filter(Boolean)
}

/** Whether a page tells consumers they can withdraw from the contract or send goods back: whoever does sells to them too. */
export const speaksToConsumers = async (html: string) =>
  (await sentences(html)).some(sentence => {
    const said = sentence.toLowerCase()
    const told = (TAKE_BACK.test(said) && (CONSUMER.test(said) || FORTNIGHT.test(said))) || YOUR_RIGHT.test(said)
    return told && !CONSENT.test(said) && !DENIED.test(said)
  })

/** The sentence of a page that says the whole offer is for businesses only; undefined when none does. */
export async function businessesOnly(html: string) {
  const said = (await sentences(html)).find(sentence => {
    const statement = STATEMENTS.exec(sentence.toLowerCase())
    return statement && !ANYONE_ELSE.test(statement.groups?.who ?? statement.groups?.note ?? '')
  })
  return said?.replace(/[.!]$/, '')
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
  const pages = [html]
  for (const page of await Promise.all(terms.map(url => readLegalPage(url, baseline)))) {
    if (!('html' in page)) return undefined
    pages.push(page.html)
  }
  if ((await Promise.all(pages.map(speaksToConsumers))).includes(true)) return undefined
  return (await Promise.all(pages.map(businessesOnly))).find(said => said)
}
