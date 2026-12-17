// Offers that say themselves they are over, read in code: an end date that has passed, a campaign named with a past year.
import { short } from 'just-standards/sdk/site'

/**
 * Campaigns tied to a day of the year, named with their year: "Black Friday 2025", "Vianoce 2025", "Ostern 2024". A
 * generic "Sale 2025" or "Výpredaj 2025" is left to the judge: it is as often a clearance of last year's models, which
 * runs now, as a campaign that ended.
 */
const CAMPAIGN =
  /\b(black.?friday|cyber.?monday|christmas|xmas|vianoc\w*|weihnacht\w*|easter|velk\w*noc\w*|ostern|valentin\w*|halloween|silvester|mikul\w*)\s*[-–:]?\s*(20\d\d)\b/gi

/** Words an end date follows: "valid until", "platí do", "gültig bis", "valable jusqu'au"… */
const ENDS = [
  'until|till|valid (?:until|through|thru|to)|ends?(?: on)?|ending(?: on)?|expires?(?: on)?',
  'plat(?:í|ia|ná|né|ný) (?:len |iba |jen |pouze )?do|platnos[tť] do|trvá do|(?:len|iba|jen|pouze) do',
  'gültig bis(?: zum)?|nur bis(?: zum)?|läuft bis(?: zum)?|endet am',
  'ważn[eay] do|obowiązuje do|trwa do|tylko do',
  "valable jusqu['’]au|válid[oa]s? hasta(?: el)?|valid[oaie] fino al|gælder til|gildir til",
].join('|')
/** Words a range follows, whose second date is the end: "platí od 1. 11. do 30. 11. 2026", "gültig vom 1.11. bis 30.11.2026". */
const RUNS = 'plat(?:í|ia|ná|né|ný) od|platnos[tť] od|trvá od|valid from|gültig (?:vom|von|ab)|ważn[eay] od|obowiązuje od'
const DAY = String.raw`\d{1,2}\.\s?(?:\d{1,2}\.|\p{L}{3,12})\s?(?:20\d\d)?`
const DATE = String.raw`(?<d>\d{1,2})\.\s?(?<m>\d{1,2})\.\s?(?<y>20\d\d)|(?<iy>20\d\d)-(?<im>\d\d)-(?<id>\d\d)|(?<sa>\d{1,2})\/(?<sb>\d{1,2})\/(?<sy>20\d\d)|(?<nd>\d{1,2})\.?\s(?<nm>\p{L}{3,12})\.?,?\s(?<ny>20\d\d)|(?<em>\p{L}{3,9})\.?\s(?<ed>\d{1,2})(?:st|nd|rd|th)?,?\s(?<ey>20\d\d)`
const UNTIL = new RegExp(
  String.raw`(?<![\p{L}\d])(?:(?:${ENDS})|(?:${RUNS})\s*:?\s*${DAY}\s*(?:do|to|until|bis(?: zum)?|[-–]))\s*:?\s*(?:${DATE})(?!\d)`,
  'giu',
)

/** Month names by how they start, in English, Slovak, Czech, German and Polish, as dates are written ("30. novembra", "30 listopada"). */
const MONTHS = [
  /^(jan|jän|led[ne]|stycz)/,
  /^(feb|únor|lut)/,
  /^(mar|mär|břez)/,
  /^(apr|dub|kwie)/,
  /^(may|maj|máj|mai|květ)/,
  /^(jun|jún|červn|czerw)/,
  /^(jul|júl|červen[ce]|lip)/,
  /^(aug|srp|sier)/,
  /^(sep|zář|wrz)/,
  /^(oct|okt|říj|paź)/,
  /^(nov|listopad)/,
  /^(dec|dez|pros|grud)/,
]
const monthOf = (name: string) => MONTHS.findIndex(month => month.test(name.toLowerCase())) + 1

/** Said next to the date, the offer isn't shown as running: it is called over, or its end was moved. */
const OVER =
  /skončil|ukončen[áéýo]|uzavret|uzavřen|vypršal|neplat[ií]|\bexpired\b|\bended\b|\bis over\b|no longer|past (offers|deals)|abgelaufen|beendet|vorbei|zakończ|nieaktualn|predĺžen|nov[ýé] (katal[óo]g |leták )?(platí )?od|prodloužen|\bextended\b|verlängert|przedłuż/i
/** Papers, works and rates with a term of their own, no offer: a certificate, a contract, the terms, a price list, a tax. */
const PAPER =
  /certifik|certificat|zertifikat|licen[cs]|osvedčen|osvědčen|poveren|pověřen|akredit|povoleni|výnimk|výjimk|zmluv|smlouv|contract|vertrag|umow|podmienk|podmínk|terms|\bAGB\b|regulamin|\bpas\b|passport|cenník|ceník|price list|preisliste|cennik|\bSTK\b|\bTÜV\b|projekt(?!or)|project(?!or)|realizáci|przetarg|sadzb|sazb|\bVAT\b|MwSt|dotáci|dotac|grant|(otváracie|otevírací) hodiny|opening hours|öffnungszeit/i
/** An offer or a price: an end date counts only in a sentence with one, since certificates, jobs and laws end too. */
const OFFERED =
  /(?<!\p{L})(akci(?:a|e|i|u|ou|í|ový|ová|ové)|zľav\p{L}*|zlav\p{L}*|slev\p{L}*|ponuk\p{L}*|nabídk\p{L}*|výpredaj\p{L}*|výprodej\p{L}*|leták\p{L}*|kat[aá]l[oó]g\p{L}*|kup[oó]n\p{L}*|súťaž\p{L}*|soutěž\p{L}*|offer|offers(?! (?:this|a|the|you|our|its) )|sale|deals?|discount\p{L}*|promo\p{L}*|vouchers?|coupons?|angebote?s?|\p{L}*(?<!red|trans|inter|re)aktion(?:en)?|\p{L}*rabatte?|gutscheine?|ofert\p{L}*|zniżk\p{L}*|offres?|remises?|descuentos?|offert[ae]|scont[oi]|tilbud|tilboð)(?!\p{L})|[-–−]\s?\d{1,2}\s?%|\d\s?%\s?(?:off|zľav|slev|rabat)|(?<!\p{L})(?:cen[auy]|price|preis)(?!\p{L})[^.]{0,20}\d/iu
/** Where a sentence ends. A full stop after a digit is a date's, and "Akcia! Platí do…" is one offer. */
const SENTENCE = /(?<!\d)[.?]\s+(?=\p{Lu})/u
/** How far around the date such a word counts, in characters: the same line of an offer. */
const NEAR = 60

/** The last moment of the days a match can mean; a slashed date is read both ways (30/11, 11/30). */
function endOf(groups: Record<string, string | undefined>) {
  const { d, m, y, iy, im, id, sa, sb, sy, nd, nm, ny, em, ed, ey } = groups
  const readings = sy
    ? [
        [sy, sb, sa],
        [sy, sa, sb],
      ]
    : [y ? [y, m, d] : iy ? [iy, im, id] : ny ? [ny, monthOf(nm ?? ''), nd] : [ey, monthOf(em ?? ''), ed]]
  const days = readings
    .map(([year, month, day]) => [Number(year), Number(month), Number(day)] as const)
    .filter(([, month, day]) => month >= 1 && month <= 12 && day >= 1 && day <= 31)
    .map(([year, month, day]) => Date.UTC(year, month - 1, day))
  return days.length ? Math.max(...days) : undefined
}

/**
 * Offers that are over, stated in so many words: a campaign named with a past year, or an end date that has passed.
 * Read in code, before any AI, so text written for the judge can't talk them away.
 */
export function staleClaims(text: string, now: Date) {
  const year = now.getUTCFullYear()
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const around = (match: RegExpMatchArray) => text.slice(Math.max(0, (match.index ?? 0) - NEAR), (match.index ?? 0) + match[0].length + NEAR)
  /** The words around a match in its own sentence. */
  const sentence = (match: RegExpMatchArray) => {
    const at = match.index ?? 0
    const before =
      text
        .slice(Math.max(0, at - NEAR), at)
        .split(SENTENCE)
        .at(-1) ?? ''
    const after = text.slice(at + match[0].length, at + match[0].length + NEAR).split(SENTENCE)[0] ?? ''
    return before + match[0] + after
  }
  const found: string[] = []
  for (const match of text.matchAll(CAMPAIGN)) {
    if (Number(match[2]) < year && !OVER.test(around(match))) found.push(`"${short(match[0].trim())}" is a ${match[2]} campaign shown in ${year}`)
  }
  for (const match of text.matchAll(UNTIL)) {
    const end = endOf(match.groups ?? {})
    if (end === undefined || end >= today || OVER.test(around(match)) || PAPER.test(sentence(match)) || !OFFERED.test(sentence(match))) continue
    found.push(`"${short(match[0].trim())}" ended on ${new Date(end).toISOString().slice(0, 10)}`)
  }
  return [...new Set(found)]
}

const ARCHIVE =
  /arch[ií]v|(past|previous|expired|ended) (offers|deals|promotions|campaigns|sales)|(skončen|ukončen|minul|predchádzaj|předchoz|proběhl|uplynul)\S* (akci|ponuk|nabíd|zľav|slev|súťaž|soutěž)|(abgelaufene|vergangene|beendete) (angebote|aktionen)/i

const HEADINGS = 'h1, h2, h3, h4, h5, h6, summary'
/** Below every heading's level: a summary never ends a heading's section. */
const SUMMARY = 7

/**
 * The page without the sections its own headings call an archive ("Archív akcií", "Past offers"): from such a heading to
 * the next one of its level or above; a `<summary>` heads its own `<details>`. What is struck through is gone too: an end
 * date that was moved.
 */
export async function withoutArchives(html: string) {
  const headings: { level: number; text: string }[] = []
  await new HTMLRewriter()
    .on(HEADINGS, {
      element: element => void headings.push({ level: Number(element.tagName[1]) || SUMMARY, text: '' }),
      text(chunk) {
        const last = headings.at(-1)
        if (last) last.text += chunk.text
      },
    })
    .transform(new Response(html))
    .text()
  let at = -1
  let archive: number | undefined
  return new HTMLRewriter()
    .on('s, del, strike', { element: element => void element.remove() })
    .on(HEADINGS, {
      element() {
        const heading = headings[++at]
        if (!heading) return
        if (archive !== undefined && heading.level <= archive) archive = undefined
        if (archive === undefined && ARCHIVE.test(heading.text)) archive = heading.level
      },
    })
    .on('details', {
      element: element =>
        void element.onEndTag(() => {
          if (archive === SUMMARY) archive = undefined
        }),
    })
    .on('footer', { element: () => void (archive = undefined) })
    .onDocument({
      text(chunk) {
        if (archive !== undefined) chunk.remove()
      },
    })
    .transform(new Response(html))
    .text()
}
