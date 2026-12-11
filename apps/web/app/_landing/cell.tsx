'use client'

// The landing's cells are the app's: StateCell.Glyph from the standards kit, and the app's dot for a cell that doesn't apply.
import StateCell from '@justanarthur/modo-ui-standards/components/status/state-cell'
import type { ShownState } from '@justanarthur/modo-ui-standards/lib/types'
import type { SampleState } from './data.ts'

/** The sample worker whose initials a `running` cell shows. */
export const SAMPLE_WORKER = 'sonnet-fixer'

/** One cell in the app's look. `na` is the grid's "doesn't apply" dot. */
export function Cell({ state, size, className }: { state: SampleState | ShownState; size?: 'default' | 'small'; className?: string }) {
  if (state === 'na')
    return (
      <span aria-hidden className={`ls-na${size === 'small' ? ' ls-na-small' : ''}${className ? ` ${className}` : ''}`}>
        <span />
      </span>
    )
  return <StateCell.Glyph state={state} size={size} worker={SAMPLE_WORKER} className={className} />
}
