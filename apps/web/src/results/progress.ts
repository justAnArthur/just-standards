// The bar over the grid while a check run goes: how many of the run's cells have a result from it, out of all of them.

/** The bar's value as a percentage (null while the run's size is unknown), and its label. */
export function runProgress(state: 'queued' | 'running', { done, total }: { done: number; total: number }) {
  if (state === 'queued' || total === 0) return { value: null, label: 'Starting a sandbox…' }
  return { value: Math.round((Math.min(done, total) / total) * 100), label: `Checking · ${done} of ${total} cells` }
}
