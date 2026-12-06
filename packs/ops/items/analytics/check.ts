import type { Page } from 'playwright-core'
import { clickConsent, consentButtons, type Context, type Outcome, pathOf, type Visit } from 'just-standards/sdk'

/** After accepting, tags that wait for consent fire: Consent Mode updates, a tag manager's triggers, a deferred loader. */
const AFTER_ACCEPT_MS = 3000

/**
 * A pageview, by each tool's collect request: the hit itself, not its loader in the HTML. A loader that is there but
 * never sends (a placeholder ID, a script left `type="text/plain"` forever, a GTM container without a GA tag) collects
 * nothing.
 */
export const PAGEVIEWS: { name: string; match: RegExp }[] = [
  { name: 'Google Analytics 4', match: /\/g\/collect\?(?=.*\btid=G-)(?=.*\ben=page_view\b)/ },
  { name: 'Universal Analytics', match: /google-analytics\.com\/(r\/|j\/)?collect\?(?=.*\bt=pageview\b)/ },
  { name: 'Plausible', match: /\/api\/event\b/ },
  { name: 'Umami', match: /\/api\/send\b/ },
  { name: 'Matomo', match: /\/(matomo|piwik)\.php\?(?=.*\bidsite=)/ },
  { name: 'Fathom', match: /cdn\.usefathom\.com\/\?/ },
  { name: 'Simple Analytics', match: /queue\.simpleanalyticscdn\.com\// },
  { name: 'PostHog', match: /\/(i\/v0\/e|e|capture)\/?\?(?=.*\b(ip|ver|compression)=)/ },
  { name: 'Vercel Analytics', match: /\/_vercel\/insights\/view\b/ },
  { name: 'Cloudflare Web Analytics', match: /cloudflareinsights\.com\/cdn-cgi\/rum/ },
]

/** IDs left from a snippet's example: `G-XXXXXXX`, `GTM-XXXX`, `UA-000000-1`. */
const PLACEHOLDER_ID = /\b(G-X{4,}|GTM-X{4,}|UA-0+-\d|G-0{6,}|G-TEST\w*|G-1234\w*)\b/i

interface Probe {
  /** the consent banner's accept button, clicked */
  accepted?: string
}

/** Accepts the cookie banner, if there is one, as a visitor who agrees would; the hits that follow are recorded too. */
export async function probe(page: Page): Promise<Probe> {
  const accept = (await consentButtons(page)).find(button => button.kind === 'accept')
  if (!accept || !(await clickConsent(page, accept))) return {}
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(AFTER_ACCEPT_MS)
  return { accepted: accept.text }
}

/** The home page sends a pageview to an analytics tool, at once or after the visitor accepts cookies, under a real ID. */
export default async function analytics([visit]: Visit[], _ctx: Context): Promise<Outcome> {
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const { accepted } = (visit.probe ?? {}) as Probe
  const hits = visit.requests.flatMap(request => {
    const tool = PAGEVIEWS.find(candidate => candidate.match.test(request.url))
    return tool && request.status !== 0 && request.status < 400 ? [{ tool: tool.name, url: request.url, interacted: request.interacted }] : []
  })
  const consent = accepted ? ` after accepting cookies ("${accepted}")` : ' (no cookie banner to accept)'
  if (hits.length === 0) return { state: 'fail', evidence: `${pathOf(visit.final)} sent no analytics pageview${consent}` }
  const fake = hits.find(hit => PLACEHOLDER_ID.test(decodeURIComponent(hit.url)))
  if (fake)
    return { state: 'fail', evidence: `the ${fake.tool} pageview goes to a placeholder ID (${decodeURIComponent(fake.url).match(PLACEHOLDER_ID)?.[0]})` }
  const tools = [...new Set(hits.map(hit => `${hit.tool}${hit.interacted ? ' after consent' : ''}`))]
  return { state: 'pass', evidence: `pageview sent to ${tools.join(', ')}${accepted ? `; banner accepted with "${accepted}"` : ''}` }
}
