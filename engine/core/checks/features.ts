// What a site has that makes an item apply (`applies_when.feature`), read from its home page once per process. Without
// the feature a cell is not applicable (`na`): visible in the grid, never a pass.
import type { Asset, Feature, LoadedItem, Outcome } from '../workspace/index.ts'
import { get } from './expect.ts'
import { select } from './web/html.ts'
import { localesOf } from './web/locales.ts'
import { jsonLdNodes } from './web/text.ts'
import { trackerOf } from './web/trackers.ts'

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
