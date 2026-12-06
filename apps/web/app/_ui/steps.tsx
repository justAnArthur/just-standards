'use client'
// The setup's step cards, as the desktop app's first launch drew them (modo-ui-standards' Onboarding): a numbered
// glyph, the title, a done step's summary under it, an action beside it, and the current step's body open.
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { useShape } from '@justanarthur/modo-ui/lib/shape-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import type { ReactNode } from 'react'
import type { StepState } from './setup-state.ts'

function Glyph({ state, number }: { state: StepState; number: number }) {
  const Check = useIcon('check')
  if (state === 'done')
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-status-success/16 text-status-success">
        <Check size={14} strokeWidth={2} aria-hidden />
      </span>
    )
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-micro weight-medium tabular-nums',
        state === 'current' ? 'bg-foreground text-background' : 'border border-border text-muted-foreground',
      )}
    >
      {number}
    </span>
  )
}

const STATE_LABEL: Record<StepState, string> = {
  done: 'Done',
  current: 'Current step',
  todo: 'To do',
  skipped: 'Skipped',
  later: 'Later',
}

export interface StepProps {
  number: number
  title: string
  state: StepState
  /** A done step's value, a line under its title. */
  summary?: ReactNode
  /** Beside the title: Skip, Change, Install. */
  action?: ReactNode
  /** The current step's body. */
  children?: ReactNode
  /** Opens the body whatever the state: a done step being changed. */
  open?: boolean
}

export function Step({ number, title, state, summary, action, children, open }: StepProps) {
  const shape = useShape()
  const muted = state === 'todo' || state === 'later'
  return (
    <li
      aria-current={state === 'current' ? 'step' : undefined}
      className={cn('flex gap-3 border border-border bg-card p-4', shape.container, state === 'current' && 'border-foreground/24')}
    >
      <Glyph state={state} number={number} />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className={cn('text-subtitle', muted ? 'text-muted-foreground' : 'text-foreground')}>
              {title}
              <span className="sr-only"> ({STATE_LABEL[state]})</span>
            </h2>
            {state === 'skipped' && <span className="text-caption text-muted-foreground">Skipped</span>}
            {state === 'later' && summary && <span className="text-caption text-muted-foreground">{summary}</span>}
            {state === 'done' && summary && <span className="min-w-0 text-caption text-muted-foreground">{summary}</span>}
          </div>
          {action}
        </div>
        {(state === 'current' || open) && children}
      </div>
    </li>
  )
}

/** The page the steps sit on: the title, its lead, the steps and a footer line. */
export function Steps({
  title,
  lead,
  alerts,
  children,
  footer,
}: {
  title: ReactNode
  lead?: ReactNode
  /** Messages above the steps (outside their list). */
  alerts?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="flex w-full justify-center px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex w-full max-w-xl flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">{title}</h1>
          {lead && <p className="text-body text-muted-foreground">{lead}</p>}
        </header>
        {alerts}
        <ol className="m-0 flex list-none flex-col gap-3 p-0">{children}</ol>
        {footer}
      </div>
    </div>
  )
}
