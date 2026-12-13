// How a check run reads on its pages: its state as a badge, where it ran, how long it took.
import type { CheckRunSummary } from '../../../../src/execution/index.ts'

export const RUN_STATE: Record<CheckRunSummary['state'], { label: string; color: 'gray' | 'blue' | 'green' | 'red' }> = {
  queued: { label: 'Queued', color: 'gray' },
  running: { label: 'Running', color: 'blue' },
  done: { label: 'Done', color: 'green' },
  failed: { label: 'Failed', color: 'red' },
}

/**
 * Where a run ran: `Vercel Sandbox`, with why when its starter has a machine (`Vercel Sandbox: nightly runs always use
 * Vercel Sandbox`), or `your Mac (studio)` for a run on a person's machine.
 */
export function ranOn(run: Pick<CheckRunSummary, 'executor' | 'machine' | 'sandboxReason'>): string {
  if (run.executor === 'sandbox') return run.sandboxReason ? `Vercel Sandbox, because ${run.sandboxReason}` : 'Vercel Sandbox'
  if (run.executor === 'fake') return 'Made-up results (local development)'
  if (!run.machine) return 'a machine since removed'
  return `your ${run.machine.platform === 'darwin' ? 'Mac' : 'machine'} (${run.machine.name})`
}

/** `1 min 12 s`, `840 ms`; undefined until it has both ends. */
export function duration(from: Date | null, to: Date | null): string | undefined {
  if (!from || !to) return undefined
  const ms = to.getTime() - from.getTime()
  if (ms < 1000) return `${ms} ms`
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
}

export const when = (date: Date) => date.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
