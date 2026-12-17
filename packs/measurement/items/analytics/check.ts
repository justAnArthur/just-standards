import type { Page } from 'playwright-core'
import { clickConsent, consentButtons, type Context, documentBase, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import type { DomDocument } from 'just-standards/sdk/dom'

declare const document: DomDocument

/** After accepting, tags that wait for consent fire: Consent Mode updates, a tag manager's triggers, a deferred loader. */
const AFTER_ACCEPT_MS = 3000

/** A request as the tools are told apart: its host and path, and `sent`, its URL and body decoded, one per line. */
export interface Hit {
  host: string
  path: string
  url: string
  sent: string
}

/** A `key=value` parameter in a query string or a form body, batched hits one per line. */
const param = (key: string, value: string) => new RegExp(String.raw`(^|[?&\s])${key}=${value}(&|\s|$)`, 'im')
/** A `"key":"value"` pair in a JSON body. */
const json = (key: string, value: string) => new RegExp(String.raw`"${key}"\s*:\s*"${value}"`)
const on = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/**
 * A pageview, by each tool's collect request: the hit itself, not its loader in the HTML. A loader that is there but
 * never sends (a placeholder ID, a script left `type="text/plain"` forever, a GTM container without a GA tag) collects
 * nothing. A request counts when it goes to the tool's own collector, or to a first-party proxy (server-side tagging, a
 * `/stats/` rewrite) whose path or body speaks the tool's protocol; a site's own `/api/event` that answers 200 is not one.
 */
export const PAGEVIEWS: { name: string; pageview(hit: Hit): boolean }[] = [
  {
    // gtag batches events in the POST body, one per line, under the URL's shared v=2&tid=G-…
    name: 'Google Analytics 4',
    pageview: ({ path, url, sent }) =>
      /\/g\/collect$/.test(path) && param('v', '2').test(url) && param('tid', 'G-\\w+').test(url) && param('en', 'page_view').test(sent),
  },
  {
    name: 'Universal Analytics',
    pageview: ({ path, sent }) =>
      /\/(r\/|j\/)?collect$/.test(path) && param('v', '1').test(sent) && param('tid', 'UA-\\d+-\\d+').test(sent) && param('t', 'pageview').test(sent),
  },
  { name: 'Plausible', pageview: ({ sent }) => json('n', 'pageview').test(sent) && /"d"\s*:\s*"/.test(sent) },
  { name: 'Umami', pageview: ({ sent }) => json('type', 'event').test(sent) && json('website', '[0-9a-f-]{36}').test(sent) },
  { name: 'Matomo', pageview: ({ sent }) => param('idsite', '\\w+').test(sent) && param('rec', '1').test(sent) },
  { name: 'Fathom', pageview: ({ host, url }) => on(host, 'usefathom.com') && param('sid', '[A-Z0-9]+').test(url) && /[?&]p=/.test(url) },
  {
    name: 'Simple Analytics',
    pageview: ({ host, sent }) =>
      on(host, 'simpleanalyticscdn.com') || ((param('type', 'pageview').test(sent) || json('type', 'pageview').test(sent)) && /hostname/.test(sent)),
  },
  {
    name: 'PostHog',
    pageview: ({ host, path, url }) => /\/(i\/v0\/e|e|capture|batch)\/?$/.test(path) && (on(host, 'posthog.com') || param('ver', '\\d[\\w.-]*').test(url)),
  },
  {
    name: 'Mixpanel',
    pageview: ({ host, path, sent }) => (on(host, 'mixpanel.com') && /^\/track\/?$/.test(path)) || (/"mp_lib"/.test(sent) && /"token"/.test(sent)),
  },
  {
    name: 'Segment',
    pageview: ({ host, path, sent }) =>
      ((on(host, 'segment.io') || on(host, 'segmentapis.com')) && /^\/v1\/(p|page|batch)$/.test(path)) ||
      (json('type', 'page').test(sent) && /"writeKey"/.test(sent)),
  },
  {
    name: 'Pirsch',
    pageview: ({ host, path, sent }) => /\/(hit|p\/pv|api\/v1\/hit)$/.test(path) && (on(host, 'pirsch.io') || /identification_code|[?&]code=/.test(sent)),
  },
  // /_vercel/insights/view or a basePath's /<prefix>/insights/view; @vercel/analytics 2 posts to /<16-hex>/view, its body
  // the page (`o`) and the script's version (`sv`)
  {
    name: 'Vercel Analytics',
    pageview: ({ path, sent }) =>
      /\/insights\/view$/.test(path) || (/^\/[0-9a-f]{16}\/view$/.test(path) && /"o"\s*:\s*"https?:/.test(sent) && /"sv"\s*:/.test(sent)),
  },
  { name: 'Cloudflare Web Analytics', pageview: ({ path }) => /\/cdn-cgi\/rum$/.test(path) },
]

/**
 * Loaders whose tool sends nothing to an automated browser, by design: Vercel Web Analytics skips any browser that
 * reports `navigator.webdriver`, as the checker's does. With one loaded and no pageview seen, the check can't tell a
 * working setup from a broken one: couldn't measure, never pass or fail.
 */
export const SILENT_FOR_BOTS: { name: string; loader(hit: Hit, tagged: string[]): boolean }[] = [
  // /_vercel/insights/script.js, a basePath's /<prefix>/insights/script.js, Vercel's own script hosts, or @vercel/analytics
  // 2's hashed /<16 hex>/script.js (16 hex as observed, not specified) when its tag names the SDK: Speed Insights loads
  // from the same kind of path
  {
    name: 'Vercel Analytics',
    loader: ({ host, path }, tagged) =>
      /\/insights\/script(\.debug)?\.js$/.test(path) ||
      (/^\/[0-9a-f]{16}\/script\.js$/.test(path) && tagged.includes(path)) ||
      ((on(host, 'vercel-scripts.com') || on(host, 'vercel-insights.com')) && /\/script(\.debug)?\.js$/.test(path)),
  },
]
/** A loader that really arrived: a script, answered 2xx. A catch-all page answering 200 text/html, or a redirect, is none. */
const SCRIPT = /^(text|application)\/(x-)?(javascript|ecmascript)$/

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

export function hitOf(url: string, body = ''): Hit | undefined {
  try {
    const { hostname, pathname } = new URL(url)
    return { host: hostname, path: pathname, url, sent: `${decoded(url)}\n${decoded(body)}` }
  } catch {
    return undefined
  }
}

/** IDs left from a snippet's example: `G-XXXXXXX`, `GTM-XXXX`, `UA-000000-1`. */
const PLACEHOLDER_ID = /\b(G-X{4,}|GTM-X{4,}|UA-0+-\d|G-0{6,}|G-TEST\w*|G-1234\w*)\b/i

interface Probe {
  /** the consent banner's accept button, clicked */
  accepted?: string
  /** the paths of the scripts tagged as @vercel/analytics (`data-sdkn`), which tell its hashed loader from Speed Insights' */
  vercel?: string[]
}

/** The paths of the page's scripts that @vercel/analytics tagged with its SDK's name. */
const vercelScripts = async (page: Page) => {
  const base = documentBase(await page.content(), page.url())
  return (
    await page.evaluate(() => [...document.querySelectorAll('script[data-sdkn^="@vercel/analytics"]')].map(script => script.getAttribute('src') ?? ''))
  ).flatMap(src => {
    try {
      return [new URL(src, base).pathname]
    } catch {
      return []
    }
  })
}

/** Accepts the cookie banner, if there is one, as a visitor who agrees would; the hits that follow are recorded too. */
export async function probe(page: Page): Promise<Probe> {
  const accept = (await consentButtons(page)).find(button => button.kind === 'accept')
  if (!accept || !(await clickConsent(page, accept))) return { vercel: await vercelScripts(page) }
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(AFTER_ACCEPT_MS)
  return { accepted: accept.text, vercel: await vercelScripts(page) }
}

/** The home page sends a pageview to an analytics tool, at once or after the visitor accepts cookies, under a real ID. */
export default async function analytics([visit]: Visit[], _ctx: Context): Promise<Outcome> {
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const { accepted, vercel = [] } = (visit.probe ?? {}) as Probe
  const hits = visit.requests.flatMap(request => {
    const hit = hitOf(request.url, request.body)
    const tool = hit && PAGEVIEWS.find(candidate => candidate.pageview(hit))
    return tool && request.status !== 0 && request.status < 400 ? [{ tool: tool.name, sent: hit.sent, interacted: request.interacted }] : []
  })
  const consent = accepted ? ` after accepting cookies ("${accepted}")` : ' (no cookie banner to accept)'
  if (hits.length === 0) {
    const silent = visit.requests.flatMap(request => {
      const loaded = hitOf(request.url)
      const tool =
        loaded &&
        request.status >= 200 &&
        request.status < 300 &&
        SCRIPT.test(request.mime) &&
        SILENT_FOR_BOTS.find(candidate => candidate.loader(loaded, vercel))
      return tool ? [tool.name] : []
    })[0]
    if (silent)
      return {
        state: 'error',
        evidence: `${pathOf(visit.final)} loads ${silent}, which sends nothing to an automated browser such as the checker's, so its pageview can't be seen${consent}`,
      }
    return { state: 'fail', evidence: `${pathOf(visit.final)} sent no analytics pageview${consent}` }
  }
  const fake = hits.find(hit => PLACEHOLDER_ID.test(hit.sent))
  if (fake) return { state: 'fail', evidence: `the ${fake.tool} pageview goes to a placeholder ID (${fake.sent.match(PLACEHOLDER_ID)?.[0]})` }
  const tools = [...new Set(hits.map(hit => `${hit.tool}${hit.interacted ? ' after consent' : ''}`))]
  return { state: 'pass', evidence: `pageview sent to ${tools.join(', ')}${accepted ? `; banner accepted with "${accepted}"` : ''}` }
}
