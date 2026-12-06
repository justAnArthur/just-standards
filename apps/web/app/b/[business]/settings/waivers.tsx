'use client'
// The business's waivers: each cell set aside, why, until when and by whom, and Lift.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import { useRouter } from 'next/navigation'
import { startTransition, useState } from 'react'
import type { FormResult } from '../../../actions.ts'

export interface WaiverView {
  id: string
  item: string
  itemTitle: string
  asset: string
  reason: string
  until: string | null
  expired: boolean
  by: string | null
  lift: () => Promise<FormResult>
}

export function WaiverList({ waivers }: { waivers: WaiverView[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  if (!waivers.length)
    return <p className="m-0 text-body text-muted-foreground">No waivers. Waive a cell from its pane in the grid, with a reason and an end date.</p>
  return (
    <div className="flex flex-col gap-2">
      {error && (
        <p role="alert" className="m-0 text-caption text-destructive-strong">
          {error}
        </p>
      )}
      <ul aria-label="Waivers" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
        {waivers.map(waiver => (
          <li key={waiver.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b px-3 py-2 last:border-b-0">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-body text-foreground">
                {waiver.itemTitle} <span className="text-muted-foreground">on {waiver.asset}</span>
              </span>
              <span className="text-caption text-muted-foreground">
                {waiver.reason}
                {waiver.by ? ` · ${waiver.by}` : ''}
              </span>
            </div>
            {waiver.expired ? (
              <Badge variant="dot" color="gray" size="compact">
                Ended {waiver.until}
              </Badge>
            ) : (
              <span className="text-caption text-muted-foreground">{waiver.until ? `until ${waiver.until}` : 'no end date'}</span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="compact"
              loading={busy === waiver.id}
              aria-label={`Lift the waiver of ${waiver.itemTitle} on ${waiver.asset}`}
              onClick={() => {
                setBusy(waiver.id)
                startTransition(async () => {
                  const result = await waiver.lift()
                  setBusy(undefined)
                  setError(result.error)
                  router.refresh()
                })
              }}
            >
              Lift
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
