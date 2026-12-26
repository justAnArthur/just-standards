import type { Outcome } from 'just-standards/sdk'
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
  const offerEn = '(?:the |our |all |all our )?(?:plans|products|services|goods|offer|shop|store|platform|software|app)'
  const offerSk = '(?:naše |všetky |všetky naše )?(?:plány|produkty|služby|ponuka|tovar|e-?shop|platforma|aplikácia)'
  const offerCs = '(?:naše |všechny |všechny naše )?(?:plány|produkty|služby|nabídka|zboží|e-?shop|platforma|aplikace)'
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
  return new RegExp(`^(?:${ends.join('|')})(?:,? \\(?${who} (?<who>[^?]+)| \\(§[^?)]+\\))?[.!]?$`, 'u')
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

/** A section about a part of the offer, by its heading: what it says of businesses holds there only. */
const PART =
  /wholesale|b2b|großhandel|veľkoobchod|velkoobchod|leasing|(?<!\p{L})(?:plan|teil|abschnitt|časť|část|part|section|annex|príloha|příloha|anlage)(?!\p{L})/u
const HEADING = 'h1, h2, h3, h4, h5, h6'
const BLOCK = 'address, article, blockquote, br, caption, dd, div, dt, figcaption, footer, header, li, main, nav, p, section, summary, table, td, th, tr'

/**
 * The blocks of text a page shows, each with whether a heading it stands under, the higher ones too, names a part of the
 * offer: a heading or a menu is no part of the sentence after it.
 */
async function blocks(html: string) {
  const marked = new HTMLRewriter()
    .on(BLOCK, {
      element(element) {
        element.before('¶')
        element.after('¶')
      },
    })
    .on(HEADING, {
      element(element) {
        element.before(`⁋${element.tagName.slice(1)}`)
        element.after('⁌')
      },
    })
    .transform(new Response(html))
  // a block inside a heading doesn't end it
  const text = (await visibleText(await marked.text())).replace(/⁋(\d)([^⁋⁌]*)⁌/g, (_, level, title: string) => `¶#${level}${title.replaceAll('¶', ' ')}¶`)
  let open: boolean[] = []
  return text.split('¶').flatMap(block => {
    const [, level, title] = /^#(\d)(.*)$/.exec(block) ?? []
    // a heading closes those of its own level and below
    if (level) open = Object.assign(open.slice(0, Number(level)), { [level]: PART.test(title?.toLowerCase() ?? '') })
    const shown = (title ?? block).trim()
    return shown ? [{ text: shown, inPart: open.some(Boolean) }] : []
  })
}
const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d])/u)

/** Whether a page tells consumers they can withdraw from the contract or send goods back: whoever does sells to them too. */
export const speaksToConsumers = async (html: string) =>
  (await blocks(html))
    .flatMap(block => sentencesOf(block.text))
    .some(sentence => {
      const said = sentence.toLowerCase()
      const told = (TAKE_BACK.test(said) && (CONSUMER.test(said) || FORTNIGHT.test(said))) || YOUR_RIGHT.test(said)
      return told && !CONSENT.test(said) && !DENIED.test(said)
    })

/** The sentence of a terms page that says the whole offer is for businesses only; undefined when none does. */
export async function businessesOnly(html: string) {
  const whole = (await blocks(html)).filter(({ inPart }) => !inPart)
  const said = whole
    .flatMap(block => sentencesOf(block.text))
    .find(sentence => {
      const statement = STATEMENTS.exec(sentence.toLowerCase())
      return statement && !ANYONE_ELSE.test(statement.groups?.who ?? '')
    })
  return said?.replace(/[.!]$/, '')
}

/** The most terms pages read for it. */
const MAX_TERMS = 6

/**
 * The sentence in which the terms a home page links say that the site sells to businesses only. It doesn't settle that
 * consumer law asks nothing. In Germany the limit must be plain to whoever orders, where consumers will see it, and
 * contracts with consumers must be kept out to a considerable degree (OLG Hamm, 16 November 2016, 12 U 52/16, headnotes 2
 * and 3, paragraphs 40, 43 and 55: a site whose terms shut consumers out, and whose notices were easy to miss, still owed
 * them their rights, https://nrwe.justiz.nrw.de/olgs/hamm/j2016/12_U_52_16_Urteil_20161116.html). Served pages don't
 * show either, so a person looks (`businessesOnlyManual`). Undefined when the terms don't say so in the languages read
 * (en, de, sk, cs), when they or the home page speak to consumers of withdrawing, or when terms it links couldn't be read:
 * a shop may keep separate terms for businesses.
 */
export async function sellsToBusinessesOnly(html: string, links: Link[], home: string) {
  if (links.some(({ text }) => WITHDRAWAL_LINK.test(text.toLowerCase()) && !CONSENT.test(text.toLowerCase()))) return undefined
  // any link that may lead to terms, by its text in any language or by its path: more read is only more care
  const named = (link: Link) => Object.values(TERMS).some(words => words.test(link.text)) || TERMS_HREF.test(pathOf(link.href))
  const terms = [...new Set(links.filter(link => named(link) && !NOT_TERMS.test(link.text)).map(link => link.href))]
  if (terms.length > MAX_TERMS) return undefined
  const baseline = await baselineOf(home)
  const pages: string[] = []
  for (const page of await Promise.all(terms.map(url => readLegalPage(url, baseline)))) {
    if (!('html' in page)) return undefined
    pages.push(page.html)
  }
  if ((await Promise.all([html, ...pages].map(speaksToConsumers))).includes(true)) return undefined
  return (await Promise.all(pages.map(businessesOnly))).find(said => said)
}

/** What a check answers instead of not met where the terms say so: what it found, the sentence, and what to look at. */
export const businessesOnlyManual = (found: string, sentence: string): Outcome => ({
  state: 'manual',
  evidence: `${found}. Its terms say "${sentence}". Look whether that is plain to a visitor before ordering, not only in the terms, and whether the order itself keeps consumers out as far as it can, such as by a clear confirmation of being a business: otherwise consumer law may still apply`,
})
