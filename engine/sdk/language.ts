// Which language a page's copy is written in, told cheaply by counting each language's most common short words. Enough to
// catch `<html lang="en">` on a Slovak page or an English page left untranslated; not a general language detector.

/**
 * Each language's frequent words that its neighbours don't share (Slovak `sa`, `pre`, `sú`; Czech `se`, `pro`, `jsou`), so
 * close languages are told apart. Lowercased, as written.
 */
const STOPWORDS: Record<string, string[]> = {
  en: 'the and of to in is for with on that this are you your from by at be or as our we it not have will can an all more'.split(' '),
  sk: 'sa je pre na sú aj ako alebo ktoré ktorý ktorá že sme ste nie len tiež už pri zo so vás vám naše našich máme môžete ich bez'.split(' '),
  cs: 'se je pro na jsou i jak nebo které který která že jsme jste ne jen také už při ze vás vám naše našich máme můžete jejich bez'.split(' '),
  de: 'der die das und ist zu den mit von für auf nicht sie ein eine im dem des wir ihr sind auch oder bei aus wie'.split(' '),
  fr: 'le la les et des est pour une dans du en que qui sur pas vous nous avec au ce sont aux par plus votre'.split(' '),
  es: 'el la los las y de que en es por para con una del se su al lo como más sus nuestro está pero'.split(' '),
  it: 'il la di che e per un una del della sono non con le gli nel alla anche come più dei questo nostro'.split(' '),
  // not the words Polish shares with Slovak and Czech (na, z, do, od, po, nie, to, i): a Slovak price list's `od 39 €`
  // read as Polish
  pl: 'w się jest że jak dla są przez lub oraz także tylko może naszych czy być też jesteśmy który która które'.split(' '),
  hu: 'a az és hogy nem egy is van meg ha csak már mint vagy az el ez de még kell minden'.split(' '),
  nl: 'de het een en van is dat op te zijn met voor niet aan er ook als bij door naar wij uw'.split(' '),
  pt: 'o a os as e de que em um uma para com não do da dos das por mais se no na seu sua'.split(' '),
  da: 'og i at det en til er som på de med han af for ikke der var mig sig men et har om vi jer'.split(' '),
  sv: 'och i att det som en på är av för med till den har de inte om ett vi kan oss eller från'.split(' '),
  fo: 'og í at er tað ein til sum á við hann hon ikki eru fyri hesin hetta vit tit frá eisini'.split(' '),
  is: 'og í að er það á til sem við ekki um en fyrir eru hann hún frá eða þú við okkur'.split(' '),
  fi: 'ja on ei se että oli kun mutta tai myös jos kuin ovat sekä tämä joka niin voi meidän'.split(' '),
}

/**
 * The short words close languages share, so they can't tell those apart, but which are among their commonest all the same
 * (Slovak and Czech `a`, `o`, `v`, `na`, `do`). They count for the language against every other: without them a Slovak menu
 * ("O portáli", "Otázky a odpovede") reads as Portuguese, whose own commonest words are `o`, `a`, `do`, `na`.
 */
const SHARED: Record<string, string[]> = {
  sk: 'a o v do z s k na za po od'.split(' '),
  cs: 'a o v do z s k na za po od'.split(' '),
}

/**
 * One word counts at most this many times: a list repeats its few words on every card (`od 39 €`, `na deň`), and prose
 * is told by many common words, not one.
 */
const PER_WORD = 3
/** Fewer hits than this, and the text is too short or too foreign to tell. */
const MIN_HITS = 8
/** The winner must count this many times the hits of the next language. */
const MARGIN = 1.5

export interface Detected {
  /** ISO 639-1: `sk`, `en` */
  language: string
  /** stopword hits of the winner, and of the language it beat */
  hits: number
  runnerUp?: { language: string; hits: number }
}

/** The languages the detector knows. */
export const DETECTABLE = Object.keys(STOPWORDS)

/**
 * The language of `text`, or undefined when it can't be told: too few common words, or two languages too close. With
 * `among`, only those languages are compared (a site's own), which makes close pairs reliable; `margin` is how many times
 * the next language's hits the winner must count.
 */
export function detectLanguage(text: string, among: string[] = DETECTABLE, margin = MARGIN): Detected | undefined {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  const counts = new Map<string, number>()
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  const scored = among
    .filter(language => STOPWORDS[language])
    .map(language => ({
      language,
      hits: [...new Set([...(STOPWORDS[language] ?? []), ...(SHARED[language] ?? [])])].reduce(
        (sum, word) => sum + Math.min(counts.get(word) ?? 0, PER_WORD),
        0,
      ),
    }))
    .sort((a, b) => b.hits - a.hits)
  const [best, next] = scored
  if (!best || best.hits < MIN_HITS) return undefined
  if (next && best.hits < margin * next.hits) return undefined
  return { language: best.language, hits: best.hits, ...(next ? { runnerUp: next } : {}) }
}

/**
 * The letters beyond a–z each language writes with. A word with a letter one language has and another lacks (Slovak `č`,
 * `ž`, `ô`) is that language's, whatever its frequency: menus, headings and product names are seldom common words.
 */
const LETTERS: Record<string, string> = {
  en: '',
  sk: 'áäčďéíĺľňóôŕšťúýž',
  cs: 'áčďéěíňóřšťúůýž',
  de: 'äöüß',
  fr: 'àâæçéèêëîïôœùûüÿ',
  es: 'áéíñóúü',
  it: 'àèéìíîòóù',
  pl: 'ąćęłńóśźż',
  hu: 'áéíóöőúüű',
  nl: 'éëï',
  pt: 'áâãàçéêíóôõú',
  da: 'æøå',
  sv: 'åäö',
  fo: 'áðíóúýæø',
  is: 'áðéíóúýþæö',
  fi: 'äöå',
}

/**
 * How many words of `text` only `a` explains and how many only `b` does: one of its common words the other doesn't
 * share, or a letter its alphabet has and the other's lacks. Unlike `detectLanguage`, which tells prose by its common
 * words, this weighs how much of a page each language writes, menus and listings included: what the page mostly uses.
 * Both must be languages the detector knows (`DETECTABLE`).
 */
export function languageWords(text: string, a: string, b: string): Record<string, number> {
  for (const language of [a, b]) if (!STOPWORDS[language]) throw new Error(`languageWords: ${language} is not a language the detector knows`)
  const common = (language: string) => new Set([...(STOPWORDS[language] ?? []), ...(SHARED[language] ?? [])])
  const own = (x: string, y: string) => {
    const [mine, theirs] = [common(x), common(y)]
    const letters = [...(LETTERS[x] ?? '')].filter(letter => !(LETTERS[y] ?? '').includes(letter))
    return (word: string) => (mine.has(word) && !theirs.has(word)) || letters.some(letter => word.includes(letter))
  }
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  const [ofA, ofB] = [own(a, b), own(b, a)]
  return { [a]: words.filter(ofA).length, [b]: words.filter(ofB).length }
}

/** Languages close enough that a short text of one reads as another: Norwegian, Danish and Swedish; Czech and Slovak. */
const CLOSE = [
  ['nb', 'nn', 'no', 'da', 'sv'],
  ['cs', 'sk'],
]

/** Whether `a` and `b` (ISO 639-1) are the same language, or close enough that this detector can't be trusted between them. */
export const compatibleLanguages = (a: string, b: string) => a === b || CLOSE.some(group => group.includes(a) && group.includes(b))
