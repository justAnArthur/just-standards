import { ConfigError, type Outcome, secretOf, settingsOf } from '../../workspace/index.ts'
import { checkedSite, leadsToExcluded, refusedByTheGuard, whyUnanswered } from '../expect.ts'
import { ai } from './ai.ts'
import { browserCheck } from './browser.ts'
import type { Context } from '../context.ts'
import { crawlCheck } from './crawl.ts'
import { dns } from './dns.ts'
import { psi } from './psi.ts'
import { github } from './github.ts'
import { http } from './http.ts'
import { repo } from './repo.ts'
import { script } from './script.ts'
import { AiBudgetSpent, AiNotDeclared } from '../budget.ts'
import { noteLeftOut } from '../web/index.ts'
import { inRun, LEFT_ALONE_OUTCOME } from '../scan-run.ts'

export type { Context } from '../context.ts'

export async function runCheck(ctx: Context): Promise<Outcome> {
  return inRun(() => noteLeftOut(() => dispatch(ctx)))
}

/** Whether the check may read the asset's site: not one of its code, nor of an asset that is code and only names a site. */
const readsSite = ({ item: { check }, asset }: Context) =>
  asset.kind !== 'repo' && check.kind !== 'repo' && check.kind !== 'github' && !(check.kind === 'script' && check.runs_repo_code)

async function dispatch(given: Context): Promise<Outcome> {
  const { check } = given.item
  let ctx = given
  try {
    // the asset's settings for the item, held to its schema: settings that don't hold are the setup's to fix
    const settings = settingsOf(ctx.item, ctx.asset)
    if (settings !== undefined) ctx = { ...ctx, settings }
    // the site's own origin gets its asset's bypass secret, for its firewall's bypass rule; no other host does
    if (ctx.asset.url) checkedSite(ctx.asset.url, ctx.asset.check_bypass ? await secretOf(ctx.wsDir, ctx.asset.check_bypass) : undefined)
    if (ctx.asset.url && readsSite(ctx) && (await leadsToExcluded(ctx.asset.url))) return LEFT_ALONE_OUTCOME
    if (check.kind === 'http') return await http(check, ctx)
    if (check.kind === 'repo') return await repo(check, ctx)
    if (check.kind === 'github') return await github(check, ctx)
    if (check.kind === 'script') return await script(check, ctx)
    if (check.kind === 'crawl') return await crawlCheck(check, ctx)
    if (check.kind === 'dns') return await dns(check, ctx)
    if (check.kind === 'psi') return await psi(check, ctx)
    if (check.kind === 'browser') return await browserCheck(check, ctx)
    return await ai(check, ctx)
  } catch (error) {
    // the daily AI budget is spent: only the AI-judged items pause, and say why
    if (error instanceof AiBudgetSpent) return { state: 'error', reason: 'budget', evidence: error.message }
    const evidence = (error as Error).message
    // the guard refusing a request is the checker's own rule: nothing about the site, so no reason
    if (refusedByTheGuard(error)) return { state: 'error', evidence }
    // An incomplete setup: a secret the workspace names but doesn't give, an item that asks the judge without `cost: model`.
    if (error instanceof ConfigError || error instanceof AiNotDeclared) return { state: 'error', reason: 'prerequisite', evidence }
    // Anything else that escapes a check is the check failing (`error`), unless it is a request the site didn't answer for.
    // A runner that catches a request's failure itself (http, crawl, homePage) instead says only what whyUnanswered
    // knows and leaves the key out otherwise: there the failure is a request's, which may be the site's or ours, while
    // here the check let it escape, which is the check's.
    return { state: 'error', reason: whyUnanswered(error) ?? 'error', evidence }
  }
}

export { ai, cleanEnv, pageFence, readable } from './ai.ts'
export { remoteFile, remoteFiles } from './github.ts'
export { http } from './http.ts'
export { lookup } from './dns.ts'
export type { DnsType } from './dns.ts'
