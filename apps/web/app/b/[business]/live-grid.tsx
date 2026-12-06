'use client'
import { Progress } from '@justanarthur/modo-ui/components/feedback/progress'
import BusinessGrid from '@justanarthur/modo-ui-standards/blocks/business-grid'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Grid } from '../../../src/results/index.ts'
import { runChecksAction } from '../../actions.ts'
import { Submit } from '../../_ui/submit.tsx'

const POLL_MS = 1500
const live = (grid: Grid) => grid.run?.state === 'queued' || grid.run?.state === 'running'

const when = (iso: string) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })

/** Where the last run stands, over the grid: a bar while it fills, its outcome after, a way to try again if it failed. */
function RunStatus({ slug, grid }: { slug: string; grid: Grid }) {
  const counted = grid.cells.filter(cell => cell.state !== 'waived')
  const total = counted.length
  const checked = counted.filter(cell => cell.state !== 'unchecked').length
  const failing = grid.cells.filter(cell => cell.state === 'fail').length
  const { run } = grid
  if (run && live(grid))
    return (
      <div role="status" data-testid="run-status" className="flex flex-col gap-1.5">
        <Progress
          value={total ? checked : null}
          max={Math.max(total, 1)}
          label={run.state === 'queued' ? 'Starting a sandbox…' : `Checking · ${checked} of ${total} cells`}
          showValue={run.state === 'running'}
        />
        <span className="text-caption text-muted-foreground">Cells fill in as their checks finish. You can leave this page; the run goes on.</span>
      </div>
    )
  if (run?.state === 'failed')
    return (
      <div role="alert" data-testid="run-status" className="flex flex-wrap items-center gap-3 rounded-box bg-destructive-wash py-1 pr-1 pl-3">
        <p className="m-0 min-w-0 flex-1 py-1 text-body text-destructive-strong">
          The run failed{run.error ? `: ${run.error}` : '.'} {checked} of {total} cells checked.
        </p>
        <form action={runChecksAction.bind(null, slug)}>
          <Submit variant="ghost" size="compact">
            Try again
          </Submit>
        </form>
      </div>
    )
  return (
    <p role="status" data-testid="run-status" className="m-0 text-caption text-muted-foreground">
      {/* The time is the reader's own: the server's rendering of it may differ. */}
      {run ? (
        <>
          Checked{' '}
          <time dateTime={run.createdAt} suppressHydrationWarning>
            {when(run.createdAt)}
          </time>{' '}
          · {checked} of {total} cells
        </>
      ) : (
        'Not checked yet'
      )}
      {run && failing > 0 && ` · ${failing} failing`}
    </p>
  )
}

/** The grid, polled while a check run is under way so cells fill as results land. */
export function LiveGrid({ slug, initial }: { slug: string; initial: Grid }) {
  const [grid, setGrid] = useState(initial)
  const router = useRouter()
  const wasLive = useRef(live(initial))
  useEffect(() => setGrid(initial), [initial])
  // When the run ends, refresh the page around the grid (its Run button).
  useEffect(() => {
    if (wasLive.current && !live(grid)) router.refresh()
    wasLive.current = live(grid)
  }, [grid, router])
  useEffect(() => {
    if (!live(grid)) return
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/b/${encodeURIComponent(slug)}/grid`, { cache: 'no-store' }).catch(() => undefined)
      // A failed poll tries again: a new object keeps the effect going.
      if (response?.ok) setGrid((await response.json()) as Grid)
      else setGrid(current => ({ ...current }))
    }, POLL_MS)
    return () => clearTimeout(timer)
  }, [grid, slug])

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-labelledby="grid">
      <h2 id="grid" className="sr-only">
        Grid
      </h2>
      <RunStatus slug={slug} grid={grid} />
      {grid.business.assets.length > 0 && (
        <BusinessGrid
          business={grid.business}
          packs={grid.packs}
          cells={grid.cells}
          workers={[]}
          fixDisabled
          fixDisabledReason="Fix runs start from your machine, once it is connected (a later phase)."
          className="min-h-[24rem] flex-1"
        />
      )}
    </section>
  )
}
