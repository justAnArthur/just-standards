// Which of a page's links leads to who runs the site: an imprint or legal notice first, then an about page. The SDK's
// `legalPages` reads them in this order.

/** A link as a page gives it: absolute, with its visible text lowercased. */
export interface LegalLink {
  href: string
  text: string
}

/**
 * A page that states who runs the site, by a link's text: an imprint or legal notice (or a link that says only "Legal"),
 * in the languages the checks read.
 */
const IMPRINT_TEXT =
  /^legal$|^rechtliches$|impressum|imprint|anbieterkennzeichnung|legal notice|legal info(?:rmation)?|site notice|company (?:info(?:rmation)?|details)|mentions légales|aviso legal|note legali|colofon|prevádzkovateľ|údaje o (?:spoločnosti|firme|společnosti)|um okkum/
/**
 * The same by a link's path: a last segment of its own, with or without a file extension (`/impressum`, `/legal`,
 * `/en/legal-notice.html`, `/imprint.php`), not a word inside one (`/impressum/autor-1`).
 */
const IMPRINT_PATH = /\/(?:impressum|imprint|legal|legal-notice|site-notice|mentions-legales|aviso-legal|note-legali|colofon)(?:\.[a-z]{2,5})?\/?$/
/** An about page, by a link's whole text ("About us", "O nás"), never "more about our process". */
const ABOUT_TEXT =
  /^(?:(?:viac|více|mehr|more) )?(?:about(?: us| the company| [\p{L}\d.-]+)?|o nás(?: a kontakt)?|o nas|o spoločnosti|o společnosti|o firme|über uns|qui sommes-nous|à propos|chi siamo|sobre nosotros|over ons|om oss)$/u
/**
 * The same by a link's path: its last segment, with or without a file extension (`/about`, `/about-us/`, `/o-nas.html`,
 * `/about/company`), never an article that says "about".
 */
const ABOUT_PATH =
  /\/(?:about(?:-us)?|about\/(?:us|company)|o-nas|o-spolocnosti|o-spolecnosti|o-firme|ueber-uns|uber-uns|a-propos|chi-siamo|over-ons|om-oss)(?:\.[a-z]{2,5})?\/?$/

/** A link's text without the arrows and punctuation around it: "About Us »" reads "about us". */
const bare = (text: string) =>
  text
    .replace(/[^\p{L}\d\s.-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** A host without its `www.`: www.brand.com and brand.com are one site. */
const bareHost = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')

const pathOf = (url: string) => {
  const { pathname } = new URL(url)
  try {
    return decodeURI(pathname).toLowerCase()
  } catch {
    return pathname.toLowerCase()
  }
}

/**
 * How a link on the site itself ranks as the way to who runs it: 0 named an imprint or legal notice by its text, 1 by
 * its path, 2 an about page by its whole text, 3 by its path; undefined for any other link.
 */
function legalLinkRank(link: LegalLink, host: string): number | undefined {
  let path: string
  try {
    if (bareHost(link.href) !== host.replace(/^www\./, '')) return undefined
    path = pathOf(link.href)
  } catch {
    return undefined
  }
  if (IMPRINT_TEXT.test(link.text)) return 0
  if (IMPRINT_PATH.test(path)) return 1
  if (ABOUT_TEXT.test(bare(link.text))) return 2
  if (ABOUT_PATH.test(path)) return 3
}

/** The links on the site itself that lead to who runs it, best first (by rank, then in document order), each once. */
export function legalLinks(links: LegalLink[], host: string) {
  const ranked = links.flatMap((link, order) => {
    const rank = legalLinkRank(link, host)
    return rank === undefined ? [] : [{ href: link.href, rank, order }]
  })
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order)
  return [...new Set(ranked.map(link => link.href))]
}
