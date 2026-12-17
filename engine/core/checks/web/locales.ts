// The languages a site declares on its home page, and where each one's home is: `<html lang>`, hreflang and a language
// switcher's links. Used by the i18n items and by the `multilingual` feature.
import { documentBase, select, type Element } from './html.ts'

export interface Locale {
  /** as declared: `sk`, `en-GB` */
  code: string
  /** the primary language, lowercased: `en` */
  language: string
  /** the URL of its home page */
  home: string
  /** where the site declares it */
  via: string[]
}

export interface Site {
  /** the home page after redirects */
  url: string
  html: string
  locales: Locale[]
}

export const primary = (code: string | undefined) => code?.trim().split(/[-_]/)[0]?.toLowerCase() ?? ''

const englishNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

/**
 * The ISO 639-2 bibliographic codes that differ from the terminology ones (`ger` for `de`): never language subtags, the
 * IANA registry having only the terminology and ISO 639-3 codes.
 */
const BIBLIOGRAPHIC = new Set([
  'alb',
  'arm',
  'baq',
  'bur',
  'chi',
  'cze',
  'dut',
  'fre',
  'geo',
  'ger',
  'gre',
  'ice',
  'mac',
  'mao',
  'may',
  'per',
  'rum',
  'slo',
  'tib',
  'wel',
])

/**
 * A language code Intl knows, with an optional script and region: `sk`, `en-GB`, `fo`, `ach`, `cmn-Hans`; not `xx`,
 * `it-sluzby` or `blog`. A three-letter code that spells a language having a two-letter one isn't a language subtag
 * (RFC 5646 §2.2.1): `mac` and `ger` are ISO 639-2 bibliographic codes, `ara` and `eng` the ones Intl canonicalizes to
 * `ar` and `en`, so a product page `/mac/` is no Macedonian home. An individual language of a macrolanguage (`cmn`,
 * `swh`, `zsm`) is a registry subtag of its own.
 */
export function isLanguage(code: string) {
  if (!/^[a-z]{2,3}([-_][a-z]{4})?([-_]([a-z]{2}|\d{3}))?$/i.test(code)) return false
  const language = primary(code)
  if (BIBLIOGRAPHIC.has(language)) return false
  try {
    if (language.length === 3 && primary(Intl.getCanonicalLocales(language)[0]) !== language) return false
    return englishNames.of(language) !== undefined
  } catch {
    return false
  }
}

// How switchers label a language besides its code and its names: Slovak sites say "Slovensky".
const EXTRA: Record<string, string[]> = {
  sk: ['slovensky', 'slovak'],
  cs: ['česky', 'cesky'],
  en: ['english', 'anglicky'],
  de: ['deutsch', 'nemecky'],
  fo: ['føroyskt', 'faroese'],
  da: ['dansk'],
  hu: ['magyar', 'maďarsky'],
  pl: ['polski', 'poľsky'],
  uk: ['українська', 'ukrajinsky'],
}

// Languages whose names a switcher's label is compared with, in English and in the language itself.
const COMMON = [
  'sk',
  'cs',
  'en',
  'de',
  'fo',
  'da',
  'hu',
  'pl',
  'uk',
  'fr',
  'es',
  'it',
  'nl',
  'pt',
  'ru',
  'sv',
  'nb',
  'fi',
  'is',
  'ro',
  'hr',
  'sl',
  'bg',
  'el',
  'tr',
  'zh',
  'ja',
  'ko',
]

/** The language a label names exactly: its English name, its own name or a common label ("English", "Slovensky", "Deutsch"). */
export function languageNamed(label: string) {
  const plain = label.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!plain || plain.length > 30) return undefined
  for (const [language, labels] of Object.entries(EXTRA)) if (labels.includes(plain)) return language
  for (const language of COMMON) {
    try {
      const names = [englishNames.of(language), new Intl.DisplayNames([language], { type: 'language', fallback: 'none' }).of(language)]
      if (names.some(name => name?.toLowerCase() === plain)) return language
    } catch {
      // a code Intl doesn't know names no language
    }
  }
}

const resolveHref = (href: string | undefined, base: string) => {
  if (!href?.trim()) return undefined
  try {
    const url = new URL(href.trim(), base)
    url.hash = ''
    return /^https?:$/.test(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

/** The first path segment under the site's root ('' for the root itself), or undefined outside it. */
function firstSegment(url: string, base: string) {
  const root = new URL(base).pathname.replace(/\/+$/, '')
  const path = new URL(url).pathname.replace(/\/+$/, '')
  if (path === root) return ''
  return path.startsWith(`${root}/`) ? (path.slice(root.length + 1).split('/')[0] as string) : undefined
}

/** The locale a path names right under the site's root: `/en`, `/sk/`, `/en-gb` (and nothing after it). */
export function localeHomeOf(url: string, base: string) {
  const root = new URL(base).pathname.replace(/\/+$/, '')
  const path = new URL(url).pathname.replace(/\/+$/, '')
  if (!path.startsWith(`${root}/`)) return undefined
  const segment = path.slice(root.length + 1)
  return !segment.includes('/') && isLanguage(segment) ? segment : undefined
}

/**
 * The language a link switches to, when it is a language switcher's link on one of the site's hosts: its `hreflang` or
 * `lang`; a label that is a language's name ("English", "Slovensky"); or a label that is a code (`EN`, `sk`) when the link
 * goes to that code's path or the site's root, or the code is one of the `known` languages (from `<html lang>` and
 * hreflang). A nav link labelled "IT" to `/it-sluzby` is not a switcher. A site with one host per language links across
 * hosts: a link to another host counts only when one of the `alternates` (the page's hreflang alternates) puts that
 * link's language on that host, so a link labelled "EN" to some other site never does. `page` is what the link resolves
 * against: the page's `documentBase`.
 */
export function switchTarget(link: Element, page: string, base: string, known: string[] = [], alternates: Alternate[] = []) {
  const href = resolveHref(link.attrs.href, page)
  if (!href) return undefined
  const host = hostOf(href)
  const hosted = host === hostOf(base) ? undefined : alternates.filter(alternate => hostOf(alternate.href) === host).map(alternate => primary(alternate.code))
  if (hosted?.length === 0) return undefined
  const target = targetOf(link, href, base, known)
  return target && (!hosted || hosted.includes(primary(target.code))) ? target : undefined
}

function targetOf(link: Element, href: string, base: string, known: string[]) {
  const declared = link.attrs.hreflang ?? link.attrs.lang
  if (declared && isLanguage(declared)) return { code: declared, href }
  const label = (link.text.trim() || link.attrs['aria-label'] || link.attrs.title || '').trim()
  const named = languageNamed(label)
  if (named) return { code: named, href }
  const segment = firstSegment(href, base)
  const toIt = segment === '' || (segment !== undefined && isLanguage(segment) && primary(segment) === primary(label))
  if (/^[a-z]{2,3}([-_][a-z]{2,4})?$/i.test(label) && isLanguage(label) && (toIt || known.includes(primary(label)))) {
    return { code: label.toLowerCase(), href }
  }
}

export interface Alternate {
  code: string
  href: string
}

/** The hreflang alternates of the page at `base`, x-default left out. */
export async function alternatesOf(html: string, base: string): Promise<Alternate[]> {
  const links = await select(html, 'link[rel="alternate"][hreflang]')
  const from = documentBase(html, base)
  return links.flatMap(link => {
    const href = resolveHref(link.attrs.href, from)
    const code = link.attrs.hreflang?.trim() ?? ''
    return href && code.toLowerCase() !== 'x-default' ? [{ code, href }] : []
  })
}

export const langOf = async (html: string) => (await select(html, 'html'))[0]?.attrs.lang?.trim()

/** The languages the home page declares: its `<html lang>`, its hreflang alternates, and its language switcher's links. */
export async function localesOf(url: string, html: string, base = url): Promise<Locale[]> {
  const found: Locale[] = []
  const add = (code: string, home: string, via: string) => {
    const language = primary(code)
    if (!language || !isLanguage(code)) return
    const known = found.find(locale => locale.language === language)
    if (!known) return void found.push({ code, language, home, via: [via] })
    if (!known.via.includes(via)) known.via.push(via)
  }
  const lang = await langOf(html)
  if (lang) add(lang, url, '<html lang>')
  const alternates = await alternatesOf(html, url)
  for (const { code, href } of alternates) add(code, href, 'hreflang')
  const known = found.map(locale => locale.language)
  const from = documentBase(html, url)
  for (const link of await select(html, 'a[href]')) {
    const target = switchTarget(link, from, base, known, alternates)
    if (target) add(target.code, target.href, 'switcher')
  }
  return found
}
