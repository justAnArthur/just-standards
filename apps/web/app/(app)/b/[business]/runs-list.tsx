// The business's recent check runs, under its grid: each with its state, when, who, how long and what it found.
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Link from 'next/link'
import type { CheckRunSummary } from '../../../../src/execution/index.ts'
import { duration, RUN_STATE, ranOn, when } from './run-facts.ts'

export function RunsList({ slug, runs }: { slug: string; runs: CheckRunSummary[] }) {
  return (
    <section aria-labelledby="runs" className="flex flex-col gap-2">
      <h2 id="runs" className="m-0 text-subtitle text-foreground">
        Runs
      </h2>
      {runs.length === 0 ? (
        <p className="m-0 text-body text-muted-foreground">No check runs yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
          {runs.map(run => {
            const state = RUN_STATE[run.state]
            const took = duration(run.startedAt, run.finishedAt)
            return (
              <li key={run.id} className="border-border border-b last:border-b-0">
                <Link
                  href={`/b/${slug}/runs/${run.id}`}
                  className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Badge variant="dot" color={state.color} size="compact">
                    {state.label}
                  </Badge>
                  <span className="text-body text-foreground">{when(run.createdAt)}</span>
                  <span className="text-caption text-muted-foreground group-hover:text-foreground">
                    {run.items.length ? `${run.items.length === 1 ? run.items[0] : `${run.items.length} items`}` : 'every item'}
                    {run.startedBy ? ` · by ${run.startedBy}` : ''}
                    {` · on ${ranOn(run)}`}
                    {took ? ` · ${took}` : ''}
                  </span>
                  <span className="ml-auto text-caption tabular-nums text-muted-foreground group-hover:text-foreground">
                    {run.counts.pass} pass · {run.counts.fail} fail · {run.counts.error} error{run.counts.na ? ` · ${run.counts.na} n/a` : ''}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
