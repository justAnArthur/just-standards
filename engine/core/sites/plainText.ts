// What a change may write on a customer's site: plain words on one line. Everything else a text already has stays exactly as it
// is, in its order, and a text with more in it than that (a tag, a bracket, a line break) is left alone whole. There is nothing
// here to read as a browser or WordPress would, so nothing they read differently can slip through. It holds both ways, so a
// change can be taken back by the same rule.
//
// The Norma plugin asks the same on the site itself, in PHP: a change to one goes into the other, and both are tried on
// plain-cases.json. No Bun and no files, so that a hosted app can ask too; its bundler compiles it, as the
// package's other exports.

/** `code` names a sign ("U+202E"); `sign` is there only when it shows something. It can be a `<`: show it as text. */
export interface RefusedSign {
  code: string
  sign?: string
}

type SignsRefusal =
  /**
   * Every different sign that isn't plain, in the order of the text. A percent sign is among them only where it could begin a
   * name: before anything but a space, the end or plain punctuation, or as one of two in a word. `50 %` and `20%-off` are fine.
   * Half a surrogate pair stands alone here: such a text is another one as soon as it is stored or signed.
   */
  | { why: 'sign'; signs: RefusedSign[] }
  /** More characters than `most`. */
  | { why: 'long'; most: number }

/** The Norma plugin has no text at this path. Paths come from the sites themselves, so this is an answer and no error. */
interface PathRefusal {
  why: 'path'
}

export type TextRefusal = PathRefusal | SignsRefusal

export type ChangeRefusal =
  | PathRefusal
  /** The text there has more than plain words (`before`), or the new one has (`after`). */
  | (SignsRefusal & { of: 'before' | 'after' })
  /**
   * What has to stay was added, moved or taken out: an `&`, a `'`, an address, a name in percent signs. `had` and `has` are the
   * site's own words, addresses too: show them as text, and never log them. An address stays whatever is in it, so they can hold
   * signs that show nothing or turn the text around them.
   */
  | { why: 'kept'; had: string[]; has: string[] }

/**
 * Letters of the scripts below, digits, signs like © and €, emoji, and punctuation that ends nothing. A fixed list, so that no
 * version of Unicode here or on a site knows a sign the other doesn't, and none that shows nothing is among them. Not in it:
 * `<` `>` `[` `]` `{` `}` `\\` and the backtick, which begin a tag or a code; `"`, which ends an attribute, and `=`, without
 * which none has a value; and `&` `'` `%`, for which see below. Latin, Greek, Cyrillic, Armenian, Hebrew, Arabic, Georgian,
 * Japanese, Chinese, Korean.
 */
const LETTERS = String.raw`\u{300}-\u{34e}\u{350}-\u{36f}A-Za-z0-9 .,:;!?()\/+*#$@~_|%\-\u{2bc}\u{2070}-\u{2071}\u{2074}-\u{208e}\u{2090}-\u{209c}\u{2150}-\u{215f}\u{2212}\u{2248}\u{2264}-\u{2265}\u{a1}-\u{a8}\u{aa}-\u{ac}\u{af}-\u{24f}\u{370}-\u{3ff}\u{400}-\u{52f}\u{531}-\u{556}\u{561}-\u{587}\u{5d0}-\u{5ea}\u{621}-\u{64a}\u{660}-\u{669}\u{10d0}-\u{10ff}\u{1e00}-\u{1eff}\u{2010}-\u{2015}\u{2018}-\u{201e}\u{2020}-\u{2022}\u{2026}\u{2030}\u{2032}-\u{2033}\u{2039}-\u{203a}\u{20a0}-\u{20bf}\u{2116}\u{3041}-\u{3096}\u{30a1}-\u{30fe}\u{4e00}-\u{9fff}\u{ac00}-\u{d7a3}`
/** Each may have the sign after it that asks for its coloured form. */
const EMOJI = String.raw`\u{a9}\u{ae}\u{2122}\u{2139}\u{2190}-\u{21ff}\u{231a}-\u{231b}\u{23e9}-\u{23fa}\u{25a0}-\u{25ff}\u{2600}-\u{27bf}\u{2b00}-\u{2b59}\u{1f170}-\u{1f171}\u{1f17e}-\u{1f17f}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f1e6}-\u{1f1ff}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1f9ff}\u{1fa70}-\u{1faff}`
/** A plain sign, or in its group any other. */
const SIGNS = new RegExp(`[${LETTERS}]|[${EMOJI}]\\u{fe0f}?|([^])`, 'gu')
/** The spaces between words: a word is looked at whole. */
const SPACE = /[ \u00a0\u2009\u202f]/
/** An address, which a site may make a link or an embed of. */
const ADDRESS = /\/\/|www\.|ftp\.|[^\n]@[^\n]/iu
/** Names an SEO plugin fills in: those that only repeat what the page shows, which a change may write, and any other, which stays. */
interface Names {
  shown: RegExp
  any: RegExp
}
const NAMES = {
  yoast: { shown: /^\(?%%(title|sitename|sitedesc|sep|page)%%[.,:;!?)]*$/, any: /^\(?%%[a-z0-9_-]+%%[.,:;!?)]*$/i },
  'rank-math': { shown: /^\(?%(title|sitename|sitedesc|sep|page)%[.,:;!?)]*$/, any: /^\(?%[a-z0-9_-]+(\([a-z0-9_-]*\))?%[.,:;!?)]*$/i },
}
/**
 * Every path the plugin has (files.php and seo.php there), and in its group the SEO plugin that keeps the text. Another plugin
 * marks its names in other ways, such as #post_title, which would pass for a word: so there is no path for one.
 */
const NUMBER = String.raw`(?:0|[1-9]\d{0,11})`
const THING = `(?:pages|posts|products|categories|tags|product-categories|product-tags)/${NUMBER}|home/0`
const PATHS = [
  new RegExp(`^(?:pages|posts)/${NUMBER}/title\\.txt$`),
  new RegExp(`^pictures/${NUMBER}/alt\\.txt$`),
  new RegExp(`^(?:${THING})/(yoast|rank-math|norma)/(?:sharing-)?(?:title|description)\\.txt$`),
  // Yoast keeps no texts for sharing an author's page
  new RegExp(`^authors/${NUMBER}/(yoast)/(?:title|description)\\.txt$`),
  new RegExp(`^authors/${NUMBER}/(rank-math|norma)/(?:sharing-)?(?:title|description)\\.txt$`),
]
const LONGEST = 1000
/** Letters and signs by name that show nothing. */
const HIDDEN = /[\u115f\u1160\u2800\u3164\uffa0\ufffc\u{1d159}\u{13441}-\u{13446}]/u

/** The signs a word isn't plain for, in its order. */
function signsOf(word: string): string[] {
  // a percent sign before a letter, or two in one word, could begin a name
  const names = /%(?![-.,:;!?)/]|$)/.test(word) || word.split('%').length > 2
  return [...word.replaceAll("'", '').matchAll(SIGNS)].flatMap(([sign, other]) => (other !== undefined || (names && sign === '%') ? [sign] : []))
}
/** A sign for somebody who has to find it. One that shows nothing, or turns the text around it, is only named. */
const refusedSign = (sign: string): RefusedSign => ({
  code: `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`,
  ...(/[\p{C}\p{Z}\p{M}]/u.test(sign) || HIDDEN.test(sign) ? {} : { sign }),
})

/** What a change has to keep of a text, in its order; or why the text is more than plain words. */
function keptOf(path: string, text: string): string[] | TextRefusal {
  const at = PATHS.map(known => path.match(known)).find(Boolean)
  if (!at) return { why: 'path' }
  const names: Names | undefined = at[1] === 'yoast' || at[1] === 'rank-math' ? NAMES[at[1]] : undefined
  // a character is two units at most: a book isn't taken apart to be counted
  if (text.length > 2 * LONGEST || [...text].length > LONGEST) return { why: 'long', most: LONGEST }
  const halves = new Set(text.match(/\p{Cs}/gu))
  if (halves.size) return { why: 'sign', signs: [...halves].map(refusedSign) }
  const kept: string[] = []
  const signs = new Set<string>()
  for (const word of text.split(SPACE)) {
    const begins = word.match(/[<>[\]{}\\`"]/g)
    if (!begins && names?.shown.test(word)) continue
    if (word === '&' || word === '&amp;' || ADDRESS.test(word) || names?.any.test(word)) {
      for (const sign of begins ?? []) signs.add(sign)
      kept.push(word)
      continue
    }
    // one that is there may stay; a new one could end what a careless theme puts the text in
    kept.push(...(word.match(/'/g) ?? []))
    for (const sign of signsOf(word)) signs.add(sign)
  }
  if (signs.size) return { why: 'sign', signs: [...signs].map(refusedSign) }
  return kept
}

/** Why this text of a site can't be changed at all; undefined when it can. `path` is the Norma plugin's own: `pages/12/yoast/title.txt`. */
export function refusedText(path: string, text: string): TextRefusal | undefined {
  const kept = keptOf(path, text)
  return Array.isArray(kept) ? undefined : kept
}

/** Why this change isn't one of plain words; undefined when it is. The same for taking it back. */
export function refusedChange(path: string, before: string, after: string): ChangeRefusal | undefined {
  const [had, has] = [keptOf(path, before), keptOf(path, after)]
  if (!Array.isArray(had)) return had.why === 'path' ? had : { ...had, of: 'before' }
  if (!Array.isArray(has)) return has.why === 'path' ? has : { ...has, of: 'after' }
  return had.length === has.length && had.every((one, i) => one === has[i]) ? undefined : { why: 'kept', had, has }
}
