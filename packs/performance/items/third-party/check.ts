import type { Page } from 'playwright-core'
import { type Context, local, type Outcome, pathOf, siteOf, type Visit } from 'just-standards/sdk'

/** The Resource Timing entries in-page code reads (no DOM lib: see just-standards/sdk/dom). */
declare const performance: { getEntriesByType(type: 'resource'): { name: string; initiatorType: string; renderBlockingStatus?: string }[] }

/** In the page: the resources Chromium reports as render-blocking (Resource Timing's `renderBlockingStatus`). */
const blocking = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter(entry => entry.renderBlockingStatus === 'blocking')
      .map(entry => ({ url: String(entry.name), type: String(entry.initiatorType) })),
  ) as Promise<{ url: string; type: string }[]>

export const probe = blocking

const kind = (type: string) => (type === 'link' || type === 'css' ? 'stylesheet' : type)

/** On every visited page, no script or stylesheet from another site holds the first render. */
export default async function thirdParty(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const [first] = visits
  if (!first) return { state: 'error', evidence: 'no page was visited' }
  const site = siteOf(new URL(local(first.final)).hostname)
  const foreign = new Map<string, string>()
  let blocking = 0
  for (const visit of visits) {
    const all = (visit.probe ?? []) as { url: string; type: string }[]
    blocking += all.length
    for (const entry of all) {
      if (siteOf(new URL(local(entry.url)).hostname) !== site && !foreign.has(entry.url))
        foreign.set(entry.url, `${kind(entry.type)} ${entry.url.slice(0, 90)} (on ${pathOf(visit.final)})`)
    }
  }
  if (foreign.size) return { state: 'fail', evidence: `render-blocking from other hosts: ${[...foreign.values()].slice(0, 5).join(', ')}` }
  return { state: 'pass', evidence: `${blocking} render-blocking file${blocking === 1 ? '' : 's'} on ${visits.length} pages, all from ${site}` }
}
