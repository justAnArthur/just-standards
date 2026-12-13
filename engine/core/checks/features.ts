// What a site has that makes an item apply (`applies_when.feature`), read from its home page once per process. Without
// the feature a cell is not applicable (`na`): visible in the grid, never a pass.
import { type Asset, type Feature, Jurisdiction, type LoadedItem, type Outcome } from '../workspace/index.ts'
import { get } from './expect.ts'
import { bareHost, jsonLdNodes, localesOf, rankedLegalLinks, select, trackerOf, visibleText } from './web/index.ts'

export interface FeatureFound {
  present: boolean
  /** what was seen, or why it is taken as absent */
  evidence: string
}

/**
 * A tracker in the served HTML: a tag manager, an analytics or pixel loader, in a script's src or an inline snippet. A
 * home page can't show every tracker (a bundle may load one), so the items that need trackers to apply say so only
 * where missing one would merely leave them out; consent items check in a browser instead.
 */
const TRACKER_LOADERS: { name: string; match: RegExp }[] = [
  { name: 'Google Tag Manager', match: /googletagmanager\.com\/(gtm\.js|gtag\/js)|\/gtm\.js\?id=GTM-/ },
  { name: 'Google Analytics', match: /google-analytics\.com\/(analytics|ga)\.js|googletagmanager\.com\/gtag/ },
  { name: 'Segment', match: /cdn\.segment\.com\/analytics/ },
  { name: 'Yandex Metrica', match: /mc\.yandex\.(ru|com)\/metrika/ },
  { name: 'Mixpanel', match: /cdn\.mxpnl\.com|mixpanel\.init/ },
  { name: 'Heap', match: /heapanalytics\.com/ },
  { name: 'Meta Pixel', match: /connect\.facebook\.net\/[^/]+\/fbevents\.js/ },
  { name: 'Hotjar', match: /static\.hotjar\.com\// },
  { name: 'Microsoft Clarity', match: /clarity\.ms\/tag\// },
  { name: 'LinkedIn Insight', match: /snap\.licdn\.com\/li\.lms-analytics/ },
  { name: 'TikTok Pixel', match: /analytics\.tiktok\.com\// },
  { name: 'Microsoft Ads (UET)', match: /bat\.bing\.com\/bat\.js/ },
  { name: 'Matomo', match: /matomo\.(js|php)|piwik\.(js|php)/ },
  { name: 'Plausible', match: /plausible\.io\/js\// },
  { name: 'PostHog', match: /posthog\.com\/static\/array\.js|posthog-js/ },
]

/** Types that are a place a visitor can go to: LocalBusiness and its common subtypes. */
const PLACE =
  /LocalBusiness|Store|Restaurant|AutoRental|AutoDealer|AutoRepair|Hotel|LodgingBusiness|Dentist|MedicalClinic|Physician|Pharmacy|Bakery|CafeOrCoffeeShop|BarOrPub|HealthClub|BeautySalon|HairSalon|RealEstateAgent|TravelAgency|Library|Museum/

const LOGIN = /\b(log ?in|sign ?in|prihl[aá]s|anmelden|connexion|my account|m[oô]j [uú][cč]et)\b/i

interface Home {
  /** the URL asked for: the site's root, against which language homes are read */
  asked: string
  /** where it ended up */
  url: string
  html: string
  /** cookies set on the way, redirect hops included */
  cookies: string[]
}

/** The home page, following redirects by hand so the cookies each hop sets are kept. */
async function fetchHome(url: string): Promise<Home | undefined> {
  const cookies: string[] = []
  let current = url
  for (let hop = 0; hop < 6; hop++) {
    const response = await get(current, { redirect: 'manual' })
    cookies.push(...response.headers.getSetCookie())
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel()
      current = new URL(location, current).href
      continue
    }
    if (!response.ok) return undefined
    return { asked: url, url: current, html: await response.text(), cookies }
  }
}

const homes = new Map<string, Promise<Home | undefined>>()

function homeOf(url: string) {
  let home = homes.get(url)
  if (!home) {
    home = fetchHome(url).catch(() => undefined)
    homes.set(url, home)
  }
  return home
}

async function detect(feature: Feature, home: Home): Promise<FeatureFound> {
  switch (feature) {
    case 'multilingual': {
      // a root that redirects to /sk still has /en beside it: language homes are read against the root asked for
      const locales = await localesOf(home.url, home.html, home.asked)
      const codes = locales.map(locale => locale.code)
      return locales.length > 1
        ? { present: true, evidence: `languages ${codes.join(', ')}` }
        : { present: false, evidence: `one language${codes[0] ? ` (${codes[0]})` : ''}: no hreflang alternates or language switcher` }
    }
    case 'locations': {
      const { nodes } = await jsonLdNodes(home.html)
      const place = nodes.find(node => {
        const types = [node['@type']].flat().map(String)
        return types.some(type => PLACE.test(type)) || (!!node.address && !!(node.openingHours || node.openingHoursSpecification || node.geo))
      })
      return place
        ? { present: true, evidence: `${[place['@type']].flat().join('/')} JSON-LD` }
        : { present: false, evidence: 'no LocalBusiness (or other place) JSON-LD on the home page' }
    }
    case 'trackers': {
      const scripts = await select(home.html, 'script, iframe')
      const sources = scripts.map(script => `${script.attrs.src ?? ''} ${script.text}`)
      const loader = TRACKER_LOADERS.find(candidate => sources.some(source => candidate.match.test(source)))
      const direct = scripts.map(script => (script.attrs.src ? trackerOf(script.attrs.src) : undefined)).find(Boolean)
      const name = loader?.name ?? direct
      return name ? { present: true, evidence: `loads ${name}` } : { present: false, evidence: 'loads no known tracker or tag manager' }
    }
    case 'cookies': {
      if (home.cookies.length) return { present: true, evidence: `sets ${home.cookies.map(cookie => cookie.split('=')[0]).join(', ')}` }
      const trackers = await detect('trackers', home)
      if (trackers.present) return { present: true, evidence: `${trackers.evidence}, which sets cookies` }
      const login = await detect('login', home)
      if (login.present) return { present: true, evidence: `${login.evidence}, behind which a session cookie is set` }
      return { present: false, evidence: 'sets no cookies, loads no tracker, has no login' }
    }
    case 'login': {
      if ((await select(home.html, 'input[type="password" i]')).length) return { present: true, evidence: 'a password field on the home page' }
      const link = (await select(home.html, 'a[href]')).find(
        anchor => LOGIN.test(anchor.text) || /\/(login|signin|sign-in|account|auth)\b/i.test(anchor.attrs.href ?? ''),
      )
      return link ? { present: true, evidence: `a link to ${link.attrs.href}` } : { present: false, evidence: 'no login link or password field' }
    }
    case 'cms': {
      const [generator] = await select(home.html, 'meta[name="generator" i]')
      const cms = generator?.attrs.content?.trim() || (/\/api\/media\/file\/|payloadcms|\/wp-content\//i.test(home.html) ? 'a CMS' : '')
      return cms ? { present: true, evidence: `built with ${cms}` } : { present: false, evidence: 'no CMS seen on the home page' }
    }
    case 'video': {
      const og = (await select(home.html, 'meta[property="og:video" i], meta[property="og:video:url" i]')).length
      const video = (await select(home.html, 'video')).length
      if (og || video) return { present: true, evidence: og ? 'an og:video' : 'a <video>' }
      return { present: false, evidence: 'no og:video or <video> on the home page' }
    }
  }
}

/** Whether the asset's site has the feature; undefined when its home page can't be read (the check then runs and says so). */
export async function featureOf(feature: Feature, asset: Asset): Promise<FeatureFound | undefined> {
  if (!asset.url) return undefined
  const home = await homeOf(asset.url)
  return home && detect(feature, home)
}

/** The `na` outcome for an item whose `applies_when.feature` the asset lacks, or undefined when it applies. */
export async function notApplicable(item: Pick<LoadedItem, 'applies_when'>, asset: Asset): Promise<Outcome | undefined> {
  const feature = item.applies_when?.feature
  if (!feature) return undefined
  const found = await featureOf(feature, asset)
  if (!found || found.present) return undefined
  return { state: 'na', evidence: `not ${feature}: ${found.evidence}` }
}

// --- jurisdiction ----------------------------------------------------------------------------------------------------
//
// Where a site's business is, detected only (R3), from signals on its home page: the ccTLD, the page's language, the
// currency of its prices and the address its structured data gives (the imprint). EU-wide items apply on any site
// (R12: unsure means EU-wide only); national items aren't switched on yet, and show what was detected instead of a
// plain `na`. When they are, a national item uses the language, the currency and the ccTLD, plus the imprint only if it
// isn't the item's own subject (O7).

/** The EU's member states, by their jurisdiction code. */
export const EU_MEMBERS = new Set<Jurisdiction>([
  'at',
  'be',
  'bg',
  'cy',
  'cz',
  'de',
  'dk',
  'ee',
  'es',
  'fi',
  'fr',
  'gr',
  'hr',
  'hu',
  'ie',
  'it',
  'lt',
  'lu',
  'lv',
  'mt',
  'nl',
  'pl',
  'pt',
  'ro',
  'se',
  'si',
  'sk',
])

const COUNTRIES = new Set<string>(Jurisdiction.options)

/** A ccTLD's country: the ones that differ from their code, else the code itself when it is a known jurisdiction. */
const TLD_COUNTRY: Record<string, Jurisdiction> = { uk: 'gb', gr: 'gr', el: 'gr' }

/** The states outside the EU where EU single-market law applies too, through the EEA Agreement (the e-Commerce Directive, the GDPR). */
const EEA_ONLY = new Set<string>(['is', 'li', 'no'])

/**
 * Two-letter domains that say nothing about a country: ccTLDs sold to anyone and used as generic ones (`.io`, `.co`,
 * `.ai`, `.me`, `.tv`…), and those of territories inside the EU that are not a member state's own code (Åland, the
 * French outermost regions).
 */
const NOT_A_COUNTRY = new Set([
  ...['ac', 'ag', 'ai', 'am', 'as', 'bz', 'cc', 'cd', 'co', 'cx', 'dj', 'fm', 'gg', 'gl', 'gs', 'im', 'io', 'la', 'ly', 'me', 'ms', 'mu', 'nu'],
  ...['sc', 'sh', 'so', 'st', 'tk', 'to', 'tv', 'vc', 'vg', 'ws', 'md', 'cv', 'pw', 'gd', 'ml', 'ga', 'cf', 'gq'],
  ...['ax', 'gf', 'gp', 'mf', 'mq', 're', 'yt'],
])

/** Languages spoken as a national language in one jurisdiction only; the others (en, de, fr, es, pt, nl, it, sv, el) say nothing about the country. */
const LANGUAGE_COUNTRY: Record<string, Jurisdiction> = {
  sk: 'sk',
  cs: 'cz',
  pl: 'pl',
  hu: 'hu',
  ro: 'ro',
  bg: 'bg',
  hr: 'hr',
  sl: 'si',
  et: 'ee',
  lv: 'lv',
  lt: 'lt',
  fi: 'fi',
  da: 'dk',
  mt: 'mt',
  ga: 'ie',
  is: 'is',
  nb: 'no',
  nn: 'no',
  no: 'no',
}

/** Currencies of one jurisdiction; EUR stands for the euro area, inside the EU. */
const CURRENCY_COUNTRY: Record<string, Jurisdiction> = {
  CZK: 'cz',
  PLN: 'pl',
  HUF: 'hu',
  RON: 'ro',
  BGN: 'bg',
  SEK: 'se',
  DKK: 'dk',
  CHF: 'ch',
  GBP: 'gb',
  USD: 'us',
  NOK: 'no',
  ISK: 'is',
}

/** Country names an address may give instead of a code, in English and the country's own language. */
const COUNTRY_NAMES: Record<string, Jurisdiction> = {
  slovakia: 'sk',
  slovensko: 'sk',
  'slovak republic': 'sk',
  'slovenská republika': 'sk',
  czechia: 'cz',
  'czech republic': 'cz',
  česko: 'cz',
  'česká republika': 'cz',
  germany: 'de',
  deutschland: 'de',
  austria: 'at',
  österreich: 'at',
  poland: 'pl',
  polska: 'pl',
  hungary: 'hu',
  magyarország: 'hu',
  france: 'fr',
  italy: 'it',
  italia: 'it',
  spain: 'es',
  españa: 'es',
  netherlands: 'nl',
  nederland: 'nl',
  belgium: 'be',
  belgië: 'be',
  belgique: 'be',
  belgien: 'be',
  ireland: 'ie',
  éire: 'ie',
  frankreich: 'fr',
  estonia: 'ee',
  eesti: 'ee',
  latvia: 'lv',
  latvija: 'lv',
  lithuania: 'lt',
  lietuva: 'lt',
  finland: 'fi',
  suomi: 'fi',
  sweden: 'se',
  sverige: 'se',
  denmark: 'dk',
  danmark: 'dk',
  portugal: 'pt',
  greece: 'gr',
  hellas: 'gr',
  ελλάδα: 'gr',
  croatia: 'hr',
  hrvatska: 'hr',
  slovenia: 'si',
  slovenija: 'si',
  romania: 'ro',
  românia: 'ro',
  bulgaria: 'bg',
  българия: 'bg',
  luxembourg: 'lu',
  lëtzebuerg: 'lu',
  luxemburg: 'lu',
  malta: 'mt',
  cyprus: 'cy',
  κύπρος: 'cy',
  norway: 'no',
  norge: 'no',
  iceland: 'is',
  ísland: 'is',
  liechtenstein: 'li',
  // as German and French write them
  irland: 'ie',
  irlande: 'ie',
  allemagne: 'de',
  autriche: 'at',
  espagne: 'es',
  spanien: 'es',
  italie: 'it',
  italien: 'it',
  'pays-bas': 'nl',
  niederlande: 'nl',
  holland: 'nl',
  pologne: 'pl',
  polen: 'pl',
  suède: 'se',
  schweden: 'se',
  dänemark: 'dk',
  finlande: 'fi',
  finnland: 'fi',
  grèce: 'gr',
  griechenland: 'gr',
  tchéquie: 'cz',
  tschechien: 'cz',
  slovaquie: 'sk',
  slowakei: 'sk',
  hongrie: 'hu',
  ungarn: 'hu',
  roumanie: 'ro',
  rumänien: 'ro',
  bulgarie: 'bg',
  bulgarien: 'bg',
  croatie: 'hr',
  kroatien: 'hr',
  slovénie: 'si',
  slowenien: 'si',
  estonie: 'ee',
  estland: 'ee',
  lettonie: 'lv',
  lettland: 'lv',
  lituanie: 'lt',
  litauen: 'lt',
  chypre: 'cy',
  zypern: 'cy',
  norvège: 'no',
  norwegen: 'no',
  islande: 'is',
  switzerland: 'ch',
  schweiz: 'ch',
  'united kingdom': 'gb',
  uk: 'gb',
  'united states': 'us',
  usa: 'us',
}

/** The EU's and the EEA's countries by name, in English and their own languages ("Northern Ireland" is the UK's). */
const EEA_NAME = new RegExp(
  `(?<![\\p{L}])(?<!Northern )(?:${Object.entries(COUNTRY_NAMES)
    .filter(([name, code]) => name.length > 3 && (EU_MEMBERS.has(code) || EEA_ONLY.has(code)))
    .map(([name]) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})(?![\\p{L}])`,
  'iu',
)
/**
 * A postcode as only EU addresses write it: with its country's prefix (`D-80331`, `A-1010`, `SK-811 01`), or before a
 * town as Slovakia, Czechia, Sweden and Greece (`811 01 Bratislava`), Poland (`00-950 Warszawa`), Portugal (`1000-001
 * Lisboa`) and the Netherlands (`2011 RD Haarlem`) write theirs.
 */
const EU_POSTCODE =
  /(?<![\p{L}\d-])(?:(?:D|A|B|L|F|I|E|P|M|H|S|NL|SK|CZ|PL|DK|FI|FIN|EE|LV|LT|SI|SLO|HR|RO|BG|GR|CY|IRL)-\d{3,5}(?:\s\d{2})?|\d{3}\s\d{2}\s+\p{Lu}\p{Ll}+|\d{2}-\d{3}\s+\p{Lu}\p{Ll}+|\d{4}-\d{3}\s+\p{Lu}\p{Ll}+|\d{4}\s?[A-Z]{2}\s+\p{Lu}\p{Ll}+)/u
/** An Irish address: its Eircode (`D02 X285`) or a Dublin postal district (`Dublin 2`). */
const IRISH = /(?<![\p{L}\d])(?:[AC-FHKNPRTV-Y]\d{2}|D6W)\s?[AC-FHKNPRTV-Y\d]{4}(?![\p{L}\d])|\bDublin \d{1,2}\b/u
/**
 * A postcode of four or five digits before a town, as most of Europe writes it (`10115 Berlin`, `1010 Wien`, `2000
 * Antwerpen`): never a house number before a street (`1600 Amphitheatre Parkway`). A year before a capitalised word
 * (`2026 Elections`) reads as one too: it only keeps an item applying.
 */
const POSTCODE_TOWN =
  /(?<![\p{L}\d.,/-])\d{4,5}\s+\p{Lu}[\p{L}-]+(?![\p{L}-])(?!\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Parkway|Place|Court|Highway)(?![\p{L}]))/gu
/** Countries outside the EU and the EEA, as an address names them. */
const NON_EEA_COUNTRY = String.raw`(?<![\p{L}])(?:Switzerland|Schweiz|Suisse|Svizzera|United Kingdom|UK|England|Scotland|Wales|United States|USA|Canada|Australia|New Zealand|Japan|Brazil|Brasil|Mexico|México|India|Singapore|South Africa|Israel|Turkey|Türkiye|Ukraine|Serbia|Srbija|Bosnia|Albania|Montenegro|North Macedonia|Moldova|Georgia|Armenia|Russia|China|Korea|Argentina|Chile|Colombia|Peru|Nigeria|Kenya|Ghana|Rwanda|Egypt|Morocco|Tunisia|United Arab Emirates|Saudi Arabia|Qatar|Philippines|Indonesia|Malaysia|Thailand|Vietnam|Pakistan|Bangladesh)(?![\p{L}])`
/** A non-EU country ending the address a postcode and town start: within its line, before a separator or another company. */
const NOT_EEA = new RegExp(String.raw`^[^\n|·]{0,60}?` + NON_EEA_COUNTRY, 'u')
/** Where the next company's address may begin: its legal form. */
const NEXT_COMPANY = /(?<![\p{L}])(?:Ltd|Limited|LLC|Inc|GmbH|AG|SA|S\.A\.|BV|B\.V\.|s\.r\.o\.|a\.s\.|AB|Oy|SAS|SRL|S\.r\.l\.|plc|PLC)(?![\p{L}])/u
/** The text after a postcode and town, up to where another company's address may begin. */
const addressAfter = (text: string) => {
  const next = text.slice(1).search(NEXT_COMPANY)
  return next === -1 ? text : text.slice(0, next + 1)
}

/**
 * What in a page's text says its operator may be in the EU or the EEA: a country's name, an EU postcode or Irish
 * address, or a postcode before a town that the address doesn't place outside them ("8001 Zürich, Schweiz" does).
 */
export function eeaMention(text: string) {
  const town = [...text.matchAll(POSTCODE_TOWN)].find(match => !NOT_EEA.test(addressAfter(text.slice((match.index ?? 0) + match[0].length))))
  return text.match(EEA_NAME)?.[0] ?? text.match(EU_POSTCODE)?.[0] ?? text.match(IRISH)?.[0] ?? town?.[0]
}

/** Postcodes only one country outside the EU writes, by its domain's country: `SW1A 2AA`, `100-0013`, `CA 94103`. */
const OWN_POSTCODE: Record<string, RegExp> = {
  gb: /(?<![\p{L}\d])[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}(?![\p{L}\d])/u,
  jp: /〒\s?\d{3}-\d{4}|(?<![\d-])\d{3}-\d{4}(?![\d-])/u,
  us: /(?<![\p{L}])[A-Z]{2}\s\d{5}(?:-\d{4})?(?!\d)/u,
  ca: /(?<![\p{L}\d])[A-Z]\d[A-Z]\s?\d[A-Z]\d(?![\p{L}\d])/u,
  br: /(?<![\d-])\d{5}-\d{3}(?![\d-])/u,
  au: /(?<![\p{L}])(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s\d{4}(?!\d)/u,
}
/** An address that names a country outside the EU and the EEA: a number (a street's, a postcode) and then the country. */
const NON_EEA_ADDRESS = new RegExp(String.raw`\d[^\n|·]{0,80}?` + NON_EEA_COUNTRY, 'u')

/**
 * Where a page places its operator outside the EU and the EEA: an address naming a country there ("10 Downing Street,
 * London SW1A 2AA, United Kingdom"), or a postcode only the domain's own country writes (`SW1A 2AA` on a .uk).
 */
export function placesOutside(text: string, domainCountry?: string) {
  return text.match(NON_EEA_ADDRESS)?.[0] ?? (domainCountry ? text.match(OWN_POSTCODE[domainCountry] ?? /(?!)/)?.[0] : undefined)
}

export interface JurisdictionSignal {
  signal: 'tld' | 'language' | 'currency' | 'address'
  /** what was seen: `.sk`, `sk-SK`, `EUR`, `Slovakia` */
  value: string
  /** the country it points to; none for the EU as a whole (`.eu`, EUR) */
  country?: Jurisdiction
  /** whether it points into the EU */
  eu: boolean
}

export interface JurisdictionFound {
  /** `yes` when a signal points into the EU, `no` when signals point only outside it, `unclear` with none */
  eu: 'yes' | 'no' | 'unclear'
  /**
   * Whether the site is in the EU beyond doubt: an imprint address in the EU, or signals of two kinds (domain,
   * language, currency) pointing into it; and nothing pointing outside. One euro sign alone is a weak signal.
   */
  confident: boolean
  /**
   * The country, on a confident detection only (R12): the ccTLD agreeing with the language or the currency, without the
   * imprint (O7: usable by every national item).
   */
  country?: Jurisdiction
  /** The country the imprint's address gives, for national items that aren't about the imprint. */
  imprint?: Jurisdiction
  /**
   * Whether the site is outside the EU and the EEA beyond doubt, for items whose law binds only operators established
   * there: a country's domain outside them points there, no signal points into them, and the page names no EU or EEA
   * country and writes no EU postcode (an operator "Registered in Ireland" on a .co.uk). The language and the currency
   * never count towards it: `en-US` is a CMS's default, and prices in USD describe the audience, as a site served to a
   * checker in the US may show. The imprint never counts towards it either (O7), though an EU address rules it out.
   * `detectJurisdiction` reads the home page only, so there it is a candidate; `jurisdictionOf` keeps it only when the
   * site's imprint, legal, about or contact pages place the operator outside the EU (positive evidence), and says which.
   */
  outside: boolean
  /** The EU or EEA country name or postcode the page writes, which keeps it from being `outside`. */
  mentions?: string
  signals: JurisdictionSignal[]
  /** What was read, whether or not it points anywhere: the host and the page's declared language. */
  seen: { host: string; language?: string }
  /** In words, for a result: "in the EU (sk): .sk domain, language sk, prices in EUR". */
  evidence: string
}

const signalOf = (
  signal: JurisdictionSignal['signal'],
  value: string,
  country?: Jurisdiction,
  eu = !!country && EU_MEMBERS.has(country),
): JurisdictionSignal => ({
  signal,
  value,
  ...(country ? { country } : {}),
  eu,
})

function tldSignal(host: string): JurisdictionSignal | undefined {
  const tld = host.split('.').pop()?.toLowerCase() ?? ''
  if (tld === 'eu') return signalOf('tld', '.eu', undefined, true)
  const country = TLD_COUNTRY[tld] ?? (COUNTRIES.has(tld) && tld !== 'eu' ? (tld as Jurisdiction) : undefined)
  if (country) return signalOf('tld', `.${tld}`, country)
  // another country's domain (.jp, .br, .nz): outside the EU, though no item names its law
  return /^[a-z]{2}$/.test(tld) && !NOT_A_COUNTRY.has(tld) ? signalOf('tld', `.${tld}`, undefined, false) : undefined
}

function languageSignal(tag: string | undefined): JurisdictionSignal | undefined {
  if (!tag) return undefined
  const [language = '', region = ''] = tag.toLowerCase().replace('_', '-').split('-')
  // a region in the tag names the country (de-AT); a language alone does only when one country speaks it
  const country = COUNTRIES.has(region) && region !== 'eu' ? (region as Jurisdiction) : LANGUAGE_COUNTRY[language]
  return country ? signalOf('language', tag, country) : undefined
}

function currencySignal(code: string): JurisdictionSignal | undefined {
  const upper = code.toUpperCase()
  if (upper === 'EUR') return signalOf('currency', 'EUR', undefined, true)
  const country = CURRENCY_COUNTRY[upper]
  return country ? signalOf('currency', upper, country) : undefined
}

function addressCountry(value: unknown): Jurisdiction | undefined {
  const text = typeof value === 'string' ? value : typeof value === 'object' && value ? String((value as { name?: unknown }).name ?? '') : ''
  const plain = text.trim().toLowerCase()
  if (plain === 'gb' || plain === 'uk') return 'gb'
  if (plain.length === 2 && COUNTRIES.has(plain)) return plain as Jurisdiction
  return COUNTRY_NAMES[plain]
}

/** Every value of `key` anywhere in `node`, nested objects and arrays included. */
function valuesOf(node: unknown, key: string, found: unknown[] = []): unknown[] {
  if (Array.isArray(node)) for (const entry of node) valuesOf(entry, key, found)
  else if (node && typeof node === 'object') {
    for (const [name, value] of Object.entries(node)) {
      if (name === key) found.push(value)
      valuesOf(value, key, found)
    }
  }
  return found
}

const NAMED = { tld: 'domain', language: 'language', currency: 'prices in', address: 'address in' } as const
const said = (signal: JurisdictionSignal) => (signal.signal === 'tld' ? `${signal.value} domain` : `${NAMED[signal.signal]} ${signal.value}`)

/** The jurisdiction a home page's signals point to (see JurisdictionFound). */
export async function detectJurisdiction(url: string, html: string): Promise<JurisdictionFound> {
  const signals: JurisdictionSignal[] = []
  const add = (signal: JurisdictionSignal | undefined) =>
    signal && !signals.some(s => s.signal === signal.signal && s.value === signal.value) && signals.push(signal)

  const host = new URL(url).hostname
  add(tldSignal(host))
  const [root] = await select(html, 'html[lang]')
  const language = root?.attrs.lang?.trim() || undefined
  add(languageSignal(language))
  const [locale] = await select(html, 'meta[property="og:locale" i]')
  add(languageSignal(locale?.attrs.content?.trim()))

  const { nodes } = await jsonLdNodes(html)
  for (const code of [...valuesOf(nodes, 'priceCurrency'), ...valuesOf(nodes, 'currenciesAccepted')])
    if (typeof code === 'string') add(currencySignal(code.trim()))
  for (const meta of await select(html, 'meta[property="product:price:currency" i], meta[property="og:price:currency" i]'))
    add(currencySignal(meta.attrs.content?.trim() ?? ''))
  // in the text: the euro sign, or an ISO code next to a number ("12,90 EUR", "CZK 300")
  const text = await visibleText(html)
  if (/€/.test(text)) add(currencySignal('EUR'))
  for (const [, before, after] of text.matchAll(
    /\d[\d.,\s]*\s?(EUR|CZK|PLN|HUF|RON|BGN|SEK|DKK|CHF|GBP|USD)\b|\b(EUR|CZK|PLN|HUF|RON|BGN|SEK|DKK|CHF|GBP|USD)\s?\d/g,
  ))
    add(currencySignal((before ?? after)!))

  const imprints = [
    ...new Set(
      valuesOf(nodes, 'addressCountry')
        .map(addressCountry)
        .filter((country): country is Jurisdiction => !!country),
    ),
  ]
  for (const country of imprints) add(signalOf('address', country, country))

  const eu = signals.some(signal => signal.eu) ? 'yes' : signals.length ? 'no' : 'unclear'
  const inside = new Set(signals.filter(signal => signal.eu).map(signal => signal.signal))
  const confident = eu === 'yes' && !signals.some(signal => !signal.eu) && (inside.has('address') || inside.size >= 2)
  const mentions = eeaMention(text)
  const outside =
    !signals.some(signal => signal.eu || (signal.country && EEA_ONLY.has(signal.country))) &&
    signals.some(signal => signal.signal === 'tld' && !signal.eu) &&
    !mentions
  // one address country is the imprint's; several (a chain's branches) name none
  // confident (R12): the national ccTLD with a language or currency of the same country, never the imprint (O7)
  const tld = signals.find(signal => signal.signal === 'tld' && signal.country)
  const agrees = tld && signals.some(signal => (signal.signal === 'language' || signal.signal === 'currency') && signal.country === tld.country)
  const country = agrees ? tld.country : undefined
  const imprint = imprints.length === 1 ? imprints[0] : undefined
  const where = eu === 'yes' ? 'in the EU' : eu === 'no' ? 'outside the EU' : 'jurisdiction unclear'
  const named = country ?? imprint
  const evidence = signals.length
    ? `${where}${named ? ` (${named})` : ''}: ${signals.map(said).join(', ')}`
    : `${where}: no domain, language, currency or address on the home page points to a country`
  return {
    eu,
    confident,
    ...(country ? { country } : {}),
    ...(imprint ? { imprint } : {}),
    outside,
    ...(mentions ? { mentions } : {}),
    signals,
    seen: { host, ...(language ? { language } : {}) },
    evidence,
  }
}

/** How many of the pages that say who runs a site are read: the best-ranked ones, an imprint first. */
const LEGAL_PAGES = 3
/** Under this much visible text a page says nothing: an app shell, a bot challenge, an error. */
const LEGAL_TEXT = 200

/**
 * Whether the home page's imprint, legal, about or contact pages confirm that a site whose domain is outside the EU is
 * run from outside it: positive evidence, never the absence of EU signs. One of them must be read (the imprint may be
 * on another host, a group's; the others only on the site's own, `www.` or not) and place its operator outside the EU
 * and the EEA (`placesOutside`), and none may name an EU or EEA country or address. No such page linked, one that can't
 * be read or shows no text, or an address that can't be placed: not confirmed, and the item applies (fail closed).
 */
async function confirmOutside(home: Home, domainCountry: string | undefined): Promise<{ placed: string } | { doubt: string }> {
  const links = (await select(home.html, 'a[href]')).flatMap(anchor => {
    try {
      const url = new URL(anchor.attrs.href ?? '', home.url)
      url.hash = ''
      return /^https?:$/.test(url.protocol) && url.href !== home.url ? [{ href: url.href, text: anchor.text.toLowerCase() }] : []
    } catch {
      return []
    }
  })
  const candidates = rankedLegalLinks(links, bareHost(home.url)).slice(0, LEGAL_PAGES)
  if (!candidates.length) return { doubt: 'the home page links no imprint, legal, about or contact page' }
  let placed: string | undefined
  for (const url of candidates) {
    const response = await get(url).catch(() => undefined)
    if (!response?.ok) {
      await response?.body?.cancel()
      return { doubt: `${url} couldn't be read` }
    }
    const text = await visibleText(await response.text())
    if (text.length < LEGAL_TEXT) return { doubt: `${url} shows no text` }
    const mention = eeaMention(text)
    if (mention) return { doubt: `${url} writes "${mention}"` }
    const where = placesOutside(text, domainCountry)
    if (where && !placed) placed = `${new URL(url).pathname} gives "${where.replace(/\s+/g, ' ').trim()}"`
  }
  return placed ? { placed } : { doubt: 'no imprint, legal, about or contact page places the operator outside the EU' }
}

const confirmations = new Map<string, Promise<{ placed: string } | { doubt: string }>>()

/**
 * The jurisdiction the asset's home page points to; undefined when the page can't be read. Its `outside` is confirmed
 * from the site's imprint, legal, about or contact pages (`confirmOutside`): the home page alone never puts a site
 * outside the EU.
 */
export async function jurisdictionOf(asset: Asset): Promise<JurisdictionFound | undefined> {
  if (!asset.url) return undefined
  const home = await homeOf(asset.url)
  if (!home) return undefined
  const found = await detectJurisdiction(home.url, home.html)
  if (!found.outside) return found
  const tld = found.signals.find(signal => signal.signal === 'tld')
  const domainCountry = tld?.country ?? tld?.value.slice(1)
  let confirmation = confirmations.get(home.url)
  if (!confirmation) {
    confirmation = confirmOutside(home, domainCountry)
    confirmations.set(home.url, confirmation)
  }
  const result = await confirmation
  return 'placed' in result
    ? { ...found, evidence: `${found.evidence}; ${result.placed}` }
    : { ...found, outside: false, evidence: `${found.evidence}; not confirmed outside: ${result.doubt}` }
}

/**
 * On the anonymous scan, the `na` outcome for an EU item whose law binds only operators established in the EU or the
 * EEA (`jurisdiction_by: establishment`, as the e-Commerce Directive's Art. 5 through its Art. 3), on a site outside
 * them beyond doubt. Unsure, it applies (R12). A business that adopts the item has it checked.
 */
export async function establishmentNotApplicable(item: Pick<LoadedItem, 'jurisdictions' | 'jurisdiction_by'>, asset: Asset): Promise<Outcome | undefined> {
  if (item.jurisdiction_by !== 'establishment' || !item.jurisdictions?.includes('eu')) return undefined
  const found = await jurisdictionOf(asset)
  if (!found?.outside) return undefined
  return {
    state: 'na',
    reason: 'jurisdiction',
    evidence: `not applicable: the law binds operators established in the EU or the EEA, and the site is outside them (${found.evidence})`,
  }
}

/**
 * On the anonymous scan, the `na` outcome for a national item (its jurisdictions don't include `eu`): national items
 * aren't switched on there yet, so it says what was detected, or that the jurisdiction is unclear (O7), with the reason
 * `jurisdiction`. A business that adopts a national item has it checked: this isn't applied to its runs.
 */
export async function nationalNotApplicable(item: Pick<LoadedItem, 'jurisdictions'>, asset: Asset): Promise<Outcome | undefined> {
  const jurisdictions = item.jurisdictions
  if (!jurisdictions || jurisdictions.includes('eu')) return undefined
  const found = await jurisdictionOf(asset)
  const detected = found ? found.evidence : "jurisdiction unclear: the home page couldn't be read"
  const unclear = !found || !found.country
  return {
    state: 'na',
    reason: 'jurisdiction',
    evidence: unclear
      ? `not checked: jurisdiction unclear for ${jurisdictions.join(', ')} law (${detected})`
      : `not checked: ${jurisdictions.join(', ')} items aren't switched on yet (${detected})`,
  }
}
