import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { type AxeViolation, hostOf, pathOf, resolve, sitemapOf, sitemapPages, spread, type Visit, type VisitOptions } from '../web/index.ts'
import { local, refusedAt, sameUrl } from '../expect.ts'
import type { AxeFilter, BrowserExpect, Check, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { aside, runMemory } from '../scan-run.ts'

type BrowserCheck = Extract<Check, { kind: 'browser' }>

/** What an item's `script` module may export. */
export interface BrowserScript {
  /** `ctx` is the check's: a probe may read the asset's other pages in the same browser */
  probe?: (page: Page, visit: Visit, ctx: Context) => Promise<unknown>
  default?: (visits: Visit[], ctx: Context) => Promise<Outcome>
}

// playwright-core and axe-core take a moment to load: only a run with browser items pays for it.
let engine: Promise<typeof import('../web/index.ts')> | undefined
const browser = () => (engine ??= import('../web/index.ts'))

const visited = runMemory<Visit>()

/** A visit of its own: for an item whose probe clicks, so no other item may read the page it leaves. */
const fresh = async (url: string, options: VisitOptions) => (await browser()).visit(url, options)

/**
 * One visit per page and set of options, shared by every item of the run that asks for the same (no probe): items
 * that split axe's rules between them read one page load and one axe run per page. Like the crawl, it lasts the
 * run.
 */
function shared(url: string, options: Omit<VisitOptions, 'probe'>) {
  const key = JSON.stringify([url, options.viewport, !!options.reducedMotion, !!options.axe, options.tabs ?? 0])
  return visited(key, () => fresh(url, options))
}

const SHOWN = 5
const NOT_PAGES = /\.(pdf|jpe?g|png|webp|avif|gif|svg|xml|txt|zip|docx?|xlsx?)$/i

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`

/** The pages a check visits: its `pages`, then `sample` pages spread across the sitemap, on the asset's host. */
export async function pagesOf(check: Pick<BrowserCheck, 'pages' | 'sample'>, base: string) {
  const urls = check.pages.map(path => resolve(path, base))
  if (!check.sample) return urls
  // only which pages to sample: one that couldn't be read leaves the pages named above
  const listed = (await aside(async () => sitemapPages(await sitemapOf(base)))) ?? []
  const own = [...new Set(listed.map(local))].filter(
    url => hostOf(url) === hostOf(base) && !NOT_PAGES.test(new URL(url).pathname) && !urls.some(taken => sameUrl(taken, url)),
  )
  return [...urls, ...spread(own, check.sample)]
}

/** The violations an `axe` expectation answers for: of its impacts, and of its rules and tags when it names them. */
export function axeViolations(filter: AxeFilter, violations: AxeViolation[]) {
  return violations.filter(
    violation =>
      !!violation.impact &&
      filter.impact.includes(violation.impact) &&
      (!filter.rules || filter.rules.includes(violation.id)) &&
      (!filter.tags || violation.tags.some(tag => filter.tags!.includes(tag))),
  )
}

/** What an axe filter keeps to, for the evidence: `serious or critical axe violations`, then its rules and tags. */
const axeScope = (filter: AxeFilter) =>
  [`${filter.impact.join(' or ')} axe violations`, filter.rules && `of ${filter.rules.join(', ')}`, filter.tags && `tagged ${filter.tags.join(', ')}`]
    .filter(Boolean)
    .join(' ')

/** The first way the visits miss one expectation, as failures for the evidence. */
function judge(expect: BrowserExpect, visits: Visit[]): string[] {
  const failures: string[] = []
  for (const v of visits) {
    const where = pathOf(v.final)
    if ('axe' in expect) {
      const bad = axeViolations(expect.axe, v.axe ?? [])
      if (bad.length) failures.push(`${where}: ${bad.map(violation => `${violation.id} (${violation.impact}) ×${violation.nodes}`).join(', ')}`)
    }
    if ('console' in expect) {
      const ignore = expect.console.ignore ? new RegExp(expect.console.ignore, 'i') : undefined
      const errors = v.console.filter(message => !ignore?.test(message))
      if (errors.length)
        failures.push(
          `${where}: ${errors.length} console error${errors.length > 1 ? 's' : ''}: ${errors
            .slice(0, 2)
            .map(e => `"${e.slice(0, 140)}"`)
            .join('; ')}`,
        )
    }
    if ('transfer' in expect) {
      const total = v.requests.reduce((sum, request) => sum + request.bytes, 0)
      const js = v.requests.filter(request => request.type === 'script').reduce((sum, request) => sum + request.bytes, 0)
      const over: string[] = []
      if (expect.transfer.total_kb && total > expect.transfer.total_kb * 1024) over.push(`${kb(total)} transferred, over ${expect.transfer.total_kb} KB`)
      if (expect.transfer.js_kb && js > expect.transfer.js_kb * 1024) over.push(`JS ${kb(js)}, over ${expect.transfer.js_kb} KB`)
      if (over.length) {
        const heaviest = [...v.requests].sort((a, b) => b.bytes - a.bytes).slice(0, 3)
        failures.push(`${where}: ${over.join('; ')} (heaviest: ${heaviest.map(r => `${pathOf(r.url).slice(-50)} ${kb(r.bytes)}`).join(', ')})`)
      }
    }
    if ('trackers' in expect) {
      const allowed = expect.trackers.allow_cookies ? new RegExp(expect.trackers.allow_cookies) : undefined
      const sent = [...new Set(v.requests.filter(r => r.tracker && !r.interacted).map(r => `${r.tracker} (${new URL(r.url).host})`))]
      const cookies = v.cookies.filter(cookie => cookie.tracking && !allowed?.test(cookie.name)).map(cookie => `${cookie.name} (${cookie.tracking})`)
      if (sent.length) failures.push(`${where}: before any choice, requests to ${sent.join(', ')}`)
      if (cookies.length) failures.push(`${where}: before any choice, cookies ${cookies.slice(0, 8).join(', ')}`)
    }
  }
  return failures
}

/** What a pass says about the visits, for the evidence. */
function summary(expect: BrowserExpect, visits: Visit[]) {
  if ('transfer' in expect) {
    return visits
      .map(v => {
        const total = v.requests.reduce((sum, r) => sum + r.bytes, 0)
        const js = v.requests.filter(r => r.type === 'script').reduce((sum, r) => sum + r.bytes, 0)
        return `${pathOf(v.final)}: ${kb(total)} transferred, JS ${kb(js)}`
      })
      .join('; ')
  }
  if ('axe' in expect) return `no ${axeScope(expect.axe)}`
  if ('console' in expect) return 'no console errors'
  return 'no tracker requests or tracker cookies before any choice'
}

/** The pages a script holds something against, when it says so: whole only where nothing declarative failed beside it. */
const named = ({ pages, pages_total }: Outcome) => ({ ...(pages ? { pages } : {}), ...(pages_total ? { pages_total } : {}) })

export async function browserCheck(check: BrowserCheck, ctx: Context): Promise<Outcome> {
  const { asset } = ctx
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  if (check.expect.length === 0 && !check.script)
    return { state: 'error', reason: 'prerequisite', evidence: `${ctx.item.key}: a browser check needs expect or script` }
  const module: BrowserScript = check.script ? await import(join(ctx.item.dir, check.script)) : {}
  if (check.refusals === 'judge' && !module.default)
    return { state: 'error', reason: 'prerequisite', evidence: `${ctx.item.key}: refusals: judge needs a script whose default export judges them` }

  const urls = await pagesOf(check, asset.url)
  const probe = module.probe
  const options = {
    viewport: check.viewport,
    reducedMotion: check.reduced_motion,
    axe: check.axe || check.expect.some(e => 'axe' in e),
    tabs: check.keyboard?.tabs,
    probe: probe && ((page: Page, v: Visit) => probe(page, v, ctx)),
  }
  const answered = await Promise.all(urls.map(url => (options.probe ? fresh(url, options) : shared(url, options))))
  // the checker's own guard refused a page: nothing of the site was read, and the cause is ours, never the site's
  const guarded = answered.find(v => v.guarded)
  if (guarded) return { state: 'error', evidence: `${pathOf(guarded.url)} wasn't read: the checker's private-address guard refused its host` }
  // nor is a page that lacks what the checker didn't pass on; where the cause isn't known, no reason is given
  const lost = answered.find(v => v.lost)
  if (lost)
    return { state: 'error', ...(lost.lost === 'ours' ? { reason: 'error' as const } : {}), evidence: `${pathOf(lost.url)} wasn't judged: ${lost.error}` }
  // a page the scan didn't ask for, because the site had refused it: no answer of the site's to judge
  const withheld = answered.find((v, i) => v.withheld && (i === 0 || check.refusals === 'judge'))
  if (withheld)
    return {
      state: 'error',
      reason: 'refused',
      evidence: `${pathOf(withheld.url)} wasn't asked for again: the site had answered 429, and refuses the checker for longer than the scan can wait`,
    }
  // the refusal is what the item judges: its script reads every visit as it came back, challenge and all
  if (check.refusals === 'judge' && module.default) return module.default(answered, ctx)

  const challenged = answered.find(v => v.challenged)
  if (challenged)
    return {
      state: 'error',
      reason: 'refused',
      evidence: `${challenged.challenged} answered ${pathOf(challenged.url)} with a bot challenge (${challenged.status}): try again later, or let the checks' address through`,
    }
  // a page that refused the checker wasn't read: the first page refusing is an error, another leaves the sample
  const home = asset.url
  // a visit carries no headers: a challenge and the guard's own refusal are handled above
  const turnedAway = await Promise.all(answered.map(v => v.withheld || refusedAt({ status: v.status, headers: new Headers() }, v.url, home)))
  const refusing = answered.filter((_, i) => turnedAway[i])
  const first = answered[0]
  if (first && refusing.includes(first))
    return {
      state: 'error',
      reason: 'refused',
      evidence: `${pathOf(first.url)} answered ${first.status}: the host refused the checker, so the page wasn't read`,
    }
  // any other error status of the home page: no page to judge
  if (first && sameUrl(first.url, home) && first.status >= 400)
    return { state: 'error', reason: 'unavailable', evidence: `${pathOf(first.url)} answered ${first.status}` }
  const visits = answered.filter(v => !refusing.includes(v))
  const broken = visits.find(v => v.error || v.status === 0 || v.status >= 500)
  if (broken)
    return {
      state: 'error',
      // a server error is the site's; a page that loaded and then failed (axe, the probe) is the check's; a page that never
      // loaded (status 0) may be the site, the network or the browser, so it says no reason
      ...(broken.status >= 500 ? { reason: 'unavailable' as const } : broken.status ? { reason: 'error' as const } : {}),
      evidence: `${broken.url} ${broken.error ? `${broken.status ? 'was' : 'did not load:'} ${broken.error}` : `answered ${broken.status}`}`,
    }
  const missing = visits.filter(v => v.status >= 400)
  if (missing.length) return { state: 'fail', evidence: missing.map(v => `${pathOf(v.url)} answered ${v.status}`).join('; ') }

  const failures = check.expect.flatMap(expect => judge(expect, visits))
  const scripted = module.default ? await module.default(visits, ctx) : undefined
  const unread = refusing.length
    ? `; ${refusing.map(v => `${pathOf(v.url)} (${v.withheld ? 'not asked again' : v.status})`).join(', ')} refused the checker, not read`
    : ''
  const checked = `(${visits.map(v => pathOf(v.final)).join(', ')}; ${check.viewport}${unread})`
  if (scripted?.state === 'error') return scripted
  // the script found the site lacks what the item is about: not applicable, whatever the declarative expectations say
  if (scripted?.state === 'na' && failures.length === 0) return { state: 'na', evidence: `${scripted.evidence} ${checked}` }
  // the script can't decide, and nothing declarative failed: a person must look
  if (scripted?.state === 'manual' && failures.length === 0) return { state: 'manual', evidence: `${scripted.evidence} ${checked}` }
  if (failures.length || scripted?.state === 'fail') {
    const all = [...failures, ...(scripted?.state === 'fail' ? [scripted.evidence] : [])]
    const more = all.length > SHOWN ? `; and ${all.length - SHOWN} more` : ''
    return {
      state: 'fail',
      evidence: `${all.slice(0, SHOWN).join('; ')}${more} ${checked}`,
      ...(scripted?.state === 'fail' && !failures.length ? named(scripted) : {}),
    }
  }
  const passed = [...check.expect.map(expect => summary(expect, visits)), ...(scripted ? [scripted.evidence] : [])]
  return { state: 'pass', evidence: `${passed.join('; ')} ${checked}` }
}
