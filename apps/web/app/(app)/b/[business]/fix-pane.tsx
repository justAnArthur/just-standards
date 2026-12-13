'use client'
// A fix run's pane: the worker's session as it happens, the tools it asks to use (Allow or Deny, for who started it),
// and how it ended: the reviews, the finish note and the PR. It polls for new lines while the run is under way.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Markdown from '@justanarthur/modo-ui/components/data-display/markdown'
import { type MergeMethod, type PullRequest, RunTranscript } from '@justanarthur/modo-ui-standards'
import PrDetail from '@justanarthur/modo-ui-standards/blocks/pr-detail'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import type { FixRunView } from '../../../../src/fixes/index.ts'
import { type Folded, foldLines } from '../../../../src/transcript/index.ts'
import type { FormResult } from '../../actions.ts'
import { PaneFrame, usePaneHref } from './panes.tsx'

type View = FixRunView & { mine: boolean }
type Ended = {
  pr?: { url: string; number: number; state: string; draft?: boolean }
  summary?: string
  missing?: string[]
  outcome?: 'accepted' | 'unreviewed' | 'rejected' | 'proposal'
  cost_usd?: number
  review_cost_usd?: number
  verified?: boolean
  unverified?: string[]
}

const POLL_MS = 1500

const STATE: Record<string, { label: string; color: 'gray' | 'blue' | 'green' | 'red' | 'amber' }> = {
  queued: { label: 'Waiting for the machine', color: 'gray' },
  running: { label: 'Running', color: 'blue' },
  done: { label: 'Done', color: 'green' },
  failed: { label: 'Failed', color: 'red' },
  stopped: { label: 'Stopped', color: 'gray' },
}

const OUTCOME: Record<string, { label: string; color: 'green' | 'red' | 'amber' | 'gray'; text: string }> = {
  accepted: { label: 'Accepted', color: 'green', text: 'An independent review accepted the change.' },
  unreviewed: { label: 'Not reviewed', color: 'amber', text: 'No review accepted the change: it doesn’t count as a pass until one does.' },
  rejected: { label: 'Rejected', color: 'red', text: 'The independent review rejected the change.' },
  proposal: { label: 'Proposal', color: 'amber', text: 'This needs a person’s decision: the PR is a draft with the proposal.' },
}

/** What Claude Code asks to run, in a line a person can judge: the command, the file, or the input as JSON. */
function asked(tool: string, input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return input.command
  if (typeof input.file_path === 'string') return `${tool} ${input.file_path}`
  if (typeof input.url === 'string') return `${tool} ${input.url}`
  return JSON.stringify(input, null, 2)
}

export interface FixPaneProps {
  slug: string
  initial: View
  answer: (requestId: string, allow: boolean) => Promise<FormResult>
  stop: () => Promise<FormResult>
  /** The cell it was opened from: Back goes there. */
  back?: string
  /** Its pull request as GitHub has it now, or why it couldn't be read. */
  pr?: PullRequest
  prError?: string
  /** Approve and merge, by the GitHub App; none when the run can't be merged from here. */
  merge?: (method: MergeMethod) => Promise<FormResult>
  /** Why it can't be merged from here (not reviewed, a proposal, not yours to approve). */
  mergeNote?: string
  /** Who approved which commit, and how the merge went. */
  approvals: { headSha: string; approvedBy: string | null; at: string; result: string | null }[]
}

export function FixPane({ slug, initial, answer, stop, back, pr, prError, merge, mergeNote, approvals }: FixPaneProps) {
  const router = useRouter()
  const href = usePaneHref()
  const [view, setView] = useState(initial)
  const [folded, setFolded] = useState<Folded>(() => foldLines(initial.lines))
  const last = useRef(initial.lines.at(-1)?.seq ?? -1)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const live = view.state === 'queued' || view.state === 'running'

  // While it runs, and while a long ended run still has lines to page through: ask for the lines after the last one,
  // one request at a time (a slow answer never overlaps the next), and fold only lines not seen yet.
  const paging = live || initial.more
  useEffect(() => {
    if (!paging) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const response = await fetch(`/api/b/${encodeURIComponent(slug)}/fixes/${encodeURIComponent(initial.id)}?after=${last.current}`, {
        cache: 'no-store',
      }).catch(() => undefined)
      if (cancelled) return
      const next = response?.ok ? ((await response.json()) as View) : undefined
      if (cancelled) return
      if (next) {
        const fresh = next.lines.filter(line => line.seq > last.current)
        if (fresh.length) {
          last.current = fresh.at(-1)!.seq
          setFolded(current => foldLines(fresh, current))
        }
        setView(next)
        const ended = next.state !== 'queued' && next.state !== 'running'
        // The grid's glyph for the cell follows the run: refresh the page once it ends.
        if (ended && live) router.refresh()
        if (ended && !next.more) return
        if (next.more) return void poll()
      }
      timer = setTimeout(poll, POLL_MS)
    }
    timer = setTimeout(poll, initial.more ? 0 : POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [paging, live, slug, initial.id, initial.more, router])

  const act = (key: string, work: () => Promise<FormResult>) => {
    setBusy(key)
    startTransition(async () => {
      const result = await work()
      setError(result.error)
      setBusy(undefined)
      if (!result.error)
        // The answer shows at once: the question leaves, and the next poll confirms it.
        setView(current => ({
          ...current,
          ...(key === 'stop' ? { stopRequested: true } : {}),
          questions: current.questions.filter(q => `${q.requestId}:allow` !== key && `${q.requestId}:deny` !== key),
        }))
    })
  }

  const record = (view.record ?? {}) as Ended
  const open = view.questions
  const state = STATE[view.state]!
  const outcome = record.outcome ? OUTCOME[record.outcome] : undefined
  const items = useMemo(() => {
    const task = `Fix ${view.items.join(', ')} on ${view.asset}.`
    return folded.transcript[0]?.kind === 'user' ? folded.transcript : [{ kind: 'user' as const, id: 'task', text: task }, ...folded.transcript]
  }, [folded.transcript, view.items, view.asset])
  const title = `Fix of ${view.items.join(', ')} on ${view.asset}`

  const ending = !live && (
    <section aria-label="How it ended" className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        {outcome && (
          <Badge variant="dot" color={outcome.color} size="compact">
            {outcome.label}
          </Badge>
        )}
        {record.pr && !pr && (
          <a href={record.pr.url} className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
            Pull request #{record.pr.number}
            {record.pr.draft ? ' (draft)' : ''}
          </a>
        )}
      </div>
      {outcome && <p className="m-0 text-body text-muted-foreground">{outcome.text}</p>}
      {view.error && <p className="m-0 text-body text-foreground">{view.error}</p>}
      {record.summary && (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-body text-foreground">The worker’s note</h3>
          <Markdown className="text-body">{record.summary}</Markdown>
        </div>
      )}
      {record.missing?.length ? (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-body text-foreground">Before it can merge, a person provides</h3>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-body text-foreground">
            {record.missing.map(m => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {record.unverified?.length ? <p className="m-0 text-body text-foreground">Still failing on the preview: {record.unverified.join(', ')}.</p> : null}
      {folded.reviews.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-body text-foreground">Reviews</h3>
          <ol className="m-0 flex list-decimal flex-col gap-2 pl-5 text-body text-foreground">
            {folded.reviews.map((review, n) => (
              <li key={n} className="flex flex-col gap-1">
                <span>
                  {review.verdict === 'accept' ? 'Accepted' : review.verdict === 'reject' ? 'Rejected' : 'No verdict'}
                  {review.model ? ` by ${review.model}` : ''}
                  {review.sha ? ` at ${review.sha.slice(0, 7)}` : ''}
                  {review.error ? `: ${review.error}` : ''}
                </span>
                {review.reasons?.length ? (
                  <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-caption text-muted-foreground">
                    {review.reasons.map((reason, m) => (
                      <li key={m}>
                        {reason.file ? <span className="font-mono">{`${reason.file}${reason.line ? `:${reason.line}` : ''}`}</span> : null}
                        {reason.file ? ': ' : ''}
                        {reason.why}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      )}
      {(record.cost_usd !== undefined || folded.costUsd !== undefined) && (
        <p className="m-0 text-caption text-muted-foreground">
          Cost ${((record.cost_usd ?? folded.costUsd ?? 0) + (record.review_cost_usd ?? 0)).toFixed(2)}
          {record.review_cost_usd ? `, $${record.review_cost_usd.toFixed(2)} of it reviewing` : ''}.
        </p>
      )}
    </section>
  )

  return (
    <PaneFrame label={title}>
      <div className="flex min-h-0 flex-col gap-4 px-5 py-5">
        <header className="flex flex-col gap-2">
          {back && (
            <Link
              href={back}
              scroll={false}
              className="text-caption text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground"
            >
              Back to the cell
            </Link>
          )}
          <div className="flex items-start justify-between gap-3">
            <h2 className="m-0 text-subtitle text-foreground">{title}</h2>
            <Button variant="ghost" size="compact" onClick={() => router.push(href(null), { scroll: false })} aria-label="Close">
              Close
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Badge variant="dot" color={state.color} size="compact">
              {view.stopRequested && live ? 'Stopping' : state.label}
            </Badge>
            <span className="text-caption text-muted-foreground">
              {view.worker} on {view.machine} · {view.model}
            </span>
            {live && view.mine && !view.stopRequested && (
              <Button variant="secondary" size="compact" loading={busy === 'stop'} onClick={() => act('stop', stop)}>
                Stop
              </Button>
            )}
          </div>
        </header>

        {error && (
          <p role="alert" className="m-0 rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
            {error}
          </p>
        )}

        {view.state === 'queued' && (
          <p className="m-0 text-body text-muted-foreground">Waiting for {view.machine} to pick it up: its runner checks for work every few seconds.</p>
        )}

        {open.length > 0 && view.state === 'running' && (
          <section aria-label="Asks to use a tool" className="flex flex-col gap-3">
            {open.map(q => (
              <div key={q.requestId} className="flex flex-col gap-2 rounded-xl border border-status-warning bg-sunken p-4">
                <p className="m-0 text-body text-foreground">
                  Claude Code asks to use <span className="font-mono">{q.tool}</span>:
                </p>
                <pre
                  tabIndex={0}
                  className="m-0 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-box bg-background px-3 py-2 font-mono text-caption text-foreground"
                >
                  {asked(q.tool, q.input)}
                </pre>
                {view.mine ? (
                  <div className="flex gap-2">
                    <Button
                      size="compact"
                      loading={busy === `${q.requestId}:allow`}
                      onClick={() => act(`${q.requestId}:allow`, () => answer(q.requestId, true))}
                    >
                      Allow
                    </Button>
                    <Button
                      variant="secondary"
                      size="compact"
                      loading={busy === `${q.requestId}:deny`}
                      onClick={() => act(`${q.requestId}:deny`, () => answer(q.requestId, false))}
                    >
                      Deny
                    </Button>
                  </div>
                ) : (
                  <p className="m-0 text-caption text-muted-foreground">Who started the fix answers: it runs on their machine.</p>
                )}
              </div>
            ))}
          </section>
        )}

        {folded.notes.length > 0 && (
          <details className="text-caption text-muted-foreground">
            <summary className="cursor-pointer">The runner’s log ({folded.notes.length})</summary>
            <pre
              tabIndex={0}
              className="m-0 mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-box bg-sunken px-3 py-2 font-mono text-caption text-foreground"
            >
              {folded.notes.join('\n')}
            </pre>
          </details>
        )}

        {view.state !== 'queued' && (
          <div className="flex h-[60vh] min-h-80 overflow-hidden rounded-xl border border-border">
            <RunTranscript items={items} running={view.state === 'running'} className="flex-1" />
          </div>
        )}
        {ending}
        {!live && folded.proposal && (
          <section aria-label="Proposal" className="flex flex-col gap-2 rounded-xl border border-border p-4">
            <h3 className="m-0 text-body text-foreground">The proposal</h3>
            <p className="m-0 text-caption text-muted-foreground">
              This run changed no code: it leaves the decision to a person. Answer on its draft pull request, or start a fix once it is decided.
            </p>
            <Markdown className="text-body">{folded.proposal}</Markdown>
          </section>
        )}
        {prError && (
          <p role="alert" className="m-0 rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
            Couldn’t read its pull request: {prError}
          </p>
        )}
        {pr && (
          <section aria-label="Pull request" className="flex flex-col gap-2">
            <PrDetail
              pr={pr}
              merging={busy === 'merge'}
              onMerge={method => {
                if (!merge) return setError(mergeNote ?? 'It can’t be merged from here.')
                act('merge', async () => {
                  const result = await merge(method)
                  if (!result.error) router.refresh()
                  return result
                })
              }}
              onRecheck={() => router.refresh()}
              className="rounded-xl border border-border"
            />
            {pr.state === 'OPEN' && mergeNote && <p className="m-0 text-caption text-muted-foreground">{mergeNote}</p>}
            {approvals.length > 0 && (
              <ul aria-label="Approvals" className="m-0 flex list-none flex-col gap-1 p-0 text-caption text-muted-foreground">
                {approvals.map(a => (
                  <li key={`${a.headSha}-${a.at}`}>
                    {a.approvedBy ?? 'A former member'} approved {a.headSha.slice(0, 7)}: {a.result ?? 'merging'}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </PaneFrame>
  )
}
