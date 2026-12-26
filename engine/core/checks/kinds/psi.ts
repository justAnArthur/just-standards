import { join } from 'node:path'
import type { Check, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { resolve } from '../web/index.ts'
import { env } from '../../env/index.ts'
import { excluding } from '../../guard/index.ts'
import { type Clear, clearOf, reasonOf } from '../expect.ts'
import { runMemory } from '../scan-run.ts'

type PsiCheck = Extract<Check, { kind: 'psi' }>

const psiUrl = () => env().STANDARDS_PSI_URL

interface Experience {
  metrics?: Record<string, { percentile: number }>
}
interface Answer {
  loadingExperience?: Experience
  originLoadingExperience?: Experience
  lighthouseResult?: {
    categories?: { performance?: { score: number | null } }
    audits?: Record<string, { numericValue?: number }>
  }
  error?: { message: string }
}

/**
 * The optional `psi-key` in the workspace's `secrets.yml`, else PSI_KEY from the environment (how the web app's sandbox
 * passes it): without one, PageSpeed Insights works at a lower rate limit.
 */
async function keyOf(wsDir: string | undefined) {
  const fromEnv = process.env.PSI_KEY || undefined
  if (!wsDir) return fromEnv
  const file = Bun.file(join(wsDir, 'secrets.yml'))
  if (!(await file.exists())) return fromEnv
  const value = (Bun.YAML.parse(await file.text()) as Record<string, unknown> | null)?.['psi-key']
  return typeof value === 'string' && value ? value : fromEnv
}

interface Asked {
  ok: boolean
  status: number
  answer: Answer
}

const request = (query: URLSearchParams) =>
  fetch(`${psiUrl()}?${query}`, { signal: AbortSignal.timeout(120_000) }).then(async (response): Promise<Asked> => ({
    ok: response.ok,
    status: response.status,
    answer: (await response.json()) as Answer,
  }))

/** cwv-field and lighthouse read the same answer: one call per page and strategy in a run. A failed call isn't kept: the next item may try again. */
const answers = runMemory<Asked | Error>({ keeps: asked => !(asked instanceof Error) })

async function ask(query: URLSearchParams) {
  const key = `${query.get('url')} ${query.get('strategy')}`
  const asked = await answers(key, () => request(query).catch((error: Error) => error))
  if (asked instanceof Error) throw asked
  return asked
}

const ms = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`)

const loaded = runMemory<Clear & { why?: string }>()

/**
 * Whether PageSpeed Insights, whose Chrome loads the page with all it asks for, may be given it: with hosts to leave alone, only once our own
 * browser has loaded it, all its height as Lighthouse does, until it asked for nothing more, and met none (one it met makes the check
 * `excluded`). A page that didn't load for us, or never stops asking, may lead anywhere. No reason where the engine can't tell the cause.
 */
async function clearToLoad(page: string, viewport: PsiCheck['strategy']): Promise<Clear & { why?: string }> {
  if (!excluding()) return { clear: true }
  return loaded(JSON.stringify([page, viewport]), async () => {
    const { visit } = await import('../web/index.ts')
    const { status, error, challenged, withheld, guarded, lost, whole } = await visit(page, { viewport, whole: true })
    const no = (why: string, reason?: Clear['reason']) => ({ clear: false, why, ...reasonOf(reason) })
    if (withheld || challenged) return no("the site didn't let the checker's own browser load it first", 'refused')
    if (guarded || status === 0) return no("it didn't load in the checker's own browser first", lost === 'ours' ? 'error' : undefined)
    const answered = clearOf(status)
    if (!answered.clear) return no(`it answered the checker's own browser ${status}`, answered.reason)
    if (error) return no("the checker's own browser couldn't see it to its end first", lost === 'unknown' ? undefined : 'error')
    return whole ? answered : no("it never stopped loading in the checker's own browser, so what it still asks for isn't known", 'error')
  })
}

export async function psi(check: PsiCheck, { asset, wsDir }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const page = resolve(check.path, asset.url)
  const { clear, why, reason } = await clearToLoad(page, check.strategy)
  if (!clear) return { state: 'error', ...reasonOf(reason), evidence: `PageSpeed Insights wasn't asked for ${page}: ${why}` }
  const query = new URLSearchParams({ url: page, strategy: check.strategy, category: 'performance' })
  const key = await keyOf(wsDir)
  if (key) query.set('key', key)
  let answer: Answer
  try {
    const asked = await ask(query)
    answer = asked.answer
    if (!asked.ok || answer.error) {
      if (!key && /quota/i.test(answer.error?.message ?? '')) {
        return {
          state: 'error',
          reason: 'prerequisite',
          evidence: "PageSpeed Insights' shared keyless quota is used up: put a psi-key in the workspace's secrets.yml (or PSI_KEY in the environment)",
        }
      }
      return { state: 'error', reason: 'error', evidence: `PageSpeed Insights: ${answer.error?.message ?? asked.status}` }
    }
  } catch (error) {
    return { state: 'error', reason: 'error', evidence: `PageSpeed Insights did not answer for ${page}: ${(error as Error).message}` }
  }

  const failures: string[] = []
  const notes: string[] = []
  /** Why the field assessment can't be made: PSI's own rule, never a pass and never a fail. */
  let unassessed: string | undefined
  if (check.field) {
    // The page's own field data, else its origin's (PSI, "Real-user experience data"). A page and origin outside the
    // Chrome UX Report have none: CrUX takes only publicly discoverable, sufficiently popular pages (CrUX methodology,
    // "Eligibility"), so having none says nothing about speed, and a lab run measures something else. Without LCP or
    // CLS "the page or origin-level aggregation cannot be assessed"; without INP, LCP and CLS decide (PSI, "Core Web
    // Vitals").
    const experience = answer.loadingExperience?.metrics ? answer.loadingExperience : answer.originLoadingExperience
    const metrics = experience?.metrics
    const audits = answer.lighthouseResult?.audits ?? {}
    const lcp = metrics?.LARGEST_CONTENTFUL_PAINT_MS?.percentile
    const inp = metrics?.INTERACTION_TO_NEXT_PAINT?.percentile
    const rawCls = metrics?.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile
    const cls = rawCls === undefined ? undefined : rawCls / 100
    if (!metrics || lcp === undefined || cls === undefined) {
      const labLcp = audits['largest-contentful-paint']?.numericValue
      const labCls = audits['cumulative-layout-shift']?.numericValue
      const lab = [labLcp === undefined ? '' : `LCP ${ms(labLcp)}`, labCls === undefined ? '' : `CLS ${labCls.toFixed(2)}`].filter(Boolean).join(', ')
      unassessed = !metrics
        ? 'no Chrome UX Report field data for the page or its origin (CrUX takes only publicly discoverable, sufficiently popular pages), so Core Web Vitals cannot be assessed from real visits'
        : `the field data has no ${lcp === undefined ? 'LCP' : 'CLS'}, so Core Web Vitals cannot be assessed`
      if (lab) unassessed += `; for reference, the lab run (not a field measure): ${lab}`
    } else {
      const source = experience === answer.loadingExperience ? 'field' : 'field, origin'
      const measure = (name: string, value: number | undefined, limit: number | undefined, show: (v: number) => string) => {
        if (limit === undefined || value === undefined) return
        const line = `${name} ${show(value)}`
        if (value > limit) failures.push(`${line}, over ${show(limit)}`)
        else notes.push(line)
      }
      measure('LCP', lcp, check.field.lcp_ms, ms)
      measure('INP', inp, check.field.inp_ms, ms)
      measure('CLS', cls, check.field.cls, value => value.toFixed(2))
      if (inp === undefined && check.field.inp_ms !== undefined) notes.push('no INP in the field data: LCP and CLS decide')
      notes.push(`(${source}, ${check.strategy})`)
    }
  }
  if (check.lab?.performance !== undefined) {
    const score = answer.lighthouseResult?.categories?.performance?.score
    if (score === null || score === undefined) failures.push('no Lighthouse performance score')
    else if (score < check.lab.performance) failures.push(`Lighthouse performance ${Math.round(score * 100)}, under ${Math.round(check.lab.performance * 100)}`)
    else notes.push(`Lighthouse performance ${Math.round(score * 100)}`)
  }
  if (failures.length > 0) return { state: 'fail', evidence: `${page}: ${[...failures, ...notes, ...(unassessed ? [unassessed] : [])].join('; ')}` }
  // A check with both field and lab: a failing lab score fails (with the field's reason above); otherwise a field that
  // can't be assessed leaves it to a person, whatever the lab score.
  if (unassessed) return { state: 'manual', evidence: `${page}: ${[unassessed, ...notes].join('; ')}` }
  return { state: 'pass', evidence: `${page}: ${notes.join('; ')}` }
}
