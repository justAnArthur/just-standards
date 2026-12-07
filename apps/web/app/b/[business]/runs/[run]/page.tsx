import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { businessFor, NotAllowed } from '../../../../../src/businesses/index.ts'
import { checkRunOf, failStale } from '../../../../../src/execution/index.ts'
import { plural, signedInPage } from '../../../../_ui/session.ts'
import { Shell } from '../../../../_ui/shell.tsx'
import { duration, EXECUTOR, RUN_STATE, when } from '../../run-facts.ts'
import { RefreshWhile } from './refresh.tsx'

export const dynamic = 'force-dynamic'

/** One check run: who started it, where it ran, when and how long, what its results came to, and why it failed. */
export default async function RunPage({ params }: { params: Promise<{ business: string; run: string }> }) {
  const { user, database, nav } = await signedInPage()
  const { business: slug, run: runId } = await params
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const run = await checkRunOf(database, business.id, runId)
  if (!run) notFound()
  const state = RUN_STATE[run.state]
  const live = run.state === 'queued' || run.state === 'running'
  const total = run.counts.pass + run.counts.fail + run.counts.error + run.counts.na
  const took = duration(run.startedAt, run.finishedAt)
  const facts: [string, string][] = [
    ['Started by', run.startedBy ?? 'someone no longer here'],
    ['Checks', run.items.length ? run.items.join(', ') : 'every item the assets follow'],
    ['Ran on', EXECUTOR[run.executor]],
    ['Target', run.target === 'prod' ? 'production' : run.target],
    ['Queued', when(run.createdAt)],
    ['Started', run.startedAt ? when(run.startedAt) : 'not yet'],
    ['Finished', run.finishedAt ? when(run.finishedAt) : live ? 'still running' : '—'],
    ['Took', took ?? '—'],
  ]
  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[{ label: 'Businesses', href: '/dashboard' }, { label: business.name, href: `/b/${slug}` }, { label: `Run of ${when(run.createdAt)}` }]}
    >
      <RefreshWhile live={live} />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
        <header className="flex flex-col gap-2">
          <h1 className="m-0 text-display text-foreground">Check run</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="dot" color={state.color}>
              {state.label}
            </Badge>
            <span role="status" className="text-body text-muted-foreground">
              {live ? 'Under way; this page follows it.' : `${plural(total, 'result')} stored.`}
            </span>
          </div>
        </header>

        {run.state === 'failed' && (
          <section aria-labelledby="why" role="alert" className="flex flex-col gap-1 rounded-box bg-destructive-wash px-3 py-2">
            <h2 id="why" className="m-0 text-body weight-medium text-destructive-strong">
              Why it failed
            </h2>
            <p className="m-0 whitespace-pre-wrap break-words font-mono text-caption text-destructive-strong">{run.error ?? 'It gave no reason.'}</p>
          </section>
        )}

        <section aria-labelledby="results" className="flex flex-col gap-2">
          <h2 id="results" className="m-0 text-subtitle text-foreground">
            Results
          </h2>
          <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4">
            {(
              [
                ['pass', 'Passed', 'text-success-strong'],
                ['fail', 'Failed', 'text-destructive-strong'],
                ['error', "Couldn't check", 'text-foreground'],
                ['na', 'Not applicable', 'text-foreground'],
              ] as const
            ).map(([key, label, tone]) => (
              <li key={key} className="flex flex-col rounded-xl border border-border bg-card p-3">
                <span className={`text-title tabular-nums ${tone}`}>{run.counts[key]}</span>
                <span className="text-caption text-muted-foreground">{label}</span>
              </li>
            ))}
          </ul>
          <Link href={`/b/${slug}`} className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
            Open the grid
          </Link>
        </section>

        <section aria-labelledby="facts" className="flex flex-col gap-2">
          <h2 id="facts" className="m-0 text-subtitle text-foreground">
            Details
          </h2>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-body">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0 break-words text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="log" className="flex flex-col gap-2">
          <h2 id="log" className="m-0 text-subtitle text-foreground">
            Log
          </h2>
          {run.log ? (
            <pre
              tabIndex={0}
              aria-labelledby="log"
              className="m-0 max-h-96 overflow-auto rounded-xl border border-border bg-sunken p-3 font-mono text-caption whitespace-pre-wrap break-words text-foreground"
            >
              {run.log}
            </pre>
          ) : (
            <p className="m-0 text-body text-muted-foreground">
              {live ? 'The log shows once the run ends.' : 'The engine printed nothing besides its results.'}
            </p>
          )}
        </section>
      </div>
    </Shell>
  )
}
