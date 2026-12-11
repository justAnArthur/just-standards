'use client'
// The app's own rounded state cell (StateCell.Glyph from the standards kit), drawn on the v5 landing. A server
// component can't dot into the client module's statics, so the glyph is wrapped here.
import StateCell from '@justanarthur/modo-ui-standards/components/status/state-cell'
import type { ShownState } from '@justanarthur/modo-ui-standards/lib/types'

export function Cell({ state, size, className }: { state: ShownState; size?: 'default' | 'small'; className?: string }) {
  return <StateCell.Glyph state={state} size={size} worker="Claude Code" className={className} />
}
