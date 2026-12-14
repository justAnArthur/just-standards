import { ConfigError, type Outcome, secretOf } from '../../workspace/index.ts'
import { checkedSite, whyUnanswered } from '../expect.ts'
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
import { AiBudgetSpent } from '../budget.ts'
import { noteLeftOut } from '../web/index.ts'

export type { Context } from '../context.ts'

export async function runCheck(ctx: Context): Promise<Outcome> {
  return noteLeftOut(() => dispatch(ctx))
}

async function dispatch(ctx: Context): Promise<Outcome> {
  const { check } = ctx.item
  try {
    // the site's own origin gets its asset's bypass secret, for its firewall's bypass rule; no other host does
    if (ctx.asset.url) checkedSite(ctx.asset.url, ctx.asset.check_bypass ? await secretOf(ctx.wsDir, ctx.asset.check_bypass) : undefined)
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
    // the workspace's config (a secret it names but doesn't give) is missing; a request the site didn't answer for says
    // so; anything else a check throws is the check failing
    const reason = error instanceof ConfigError ? 'prerequisite' : (whyUnanswered(error) ?? 'error')
    return { state: 'error', reason, evidence: (error as Error).message }
  }
}

export { ai, cleanEnv, readable } from './ai.ts'
export { closeBrowser } from './browser.ts'
export { remoteFile, remoteFiles } from './github.ts'
export { http } from './http.ts'
export { lookup } from './dns.ts'
export type { DnsType } from './dns.ts'
