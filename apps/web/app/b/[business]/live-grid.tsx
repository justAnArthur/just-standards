'use client'
import BusinessGrid from '@justanarthur/modo-ui-standards/blocks/business-grid'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Grid } from '../../../src/results/index.ts'

const POLL_MS = 1500
const live = (grid: Grid) => grid.run?.state === 'queued' || grid.run?.state === 'running'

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

  const checked = grid.cells.filter(cell => cell.state !== 'unchecked').length
  return (
    <section className="flex flex-col gap-2" aria-labelledby="grid">
      <h2 id="grid" className="text-lg font-semibold">
        Grid
      </h2>
      <p className="text-sm text-muted-foreground" role="status" data-testid="run-status">
        {grid.run ? `Last run: ${grid.run.state}` : 'Not checked yet'} · {checked} of {grid.cells.length} cells checked
        {grid.run?.error ? ` · ${grid.run.error}` : ''}
      </p>
      {grid.business.assets.length > 0 && (
        <BusinessGrid
          business={grid.business}
          packs={grid.packs}
          cells={grid.cells}
          workers={[]}
          fixDisabled
          fixDisabledReason="Fix runs start from your machine, once it is connected (a later phase)."
          className="h-[70vh]"
        />
      )}
    </section>
  )
}
