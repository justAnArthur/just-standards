'use client'
// The table of every business: a group of rows per business (its name, account, score and last run over its repo and
// websites) against the pack items as columns, filtered by account or to the failing ones, polled while runs fill it.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Checkbox from '@justanarthur/modo-ui/components/inputs/checkbox'
import Select from '@justanarthur/modo-ui/components/inputs/select'
import { Progress } from '@justanarthur/modo-ui/components/feedback/progress'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { ago } from '@justanarthur/modo-ui-standards/lib/cells'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { type BusinessRow, type Dashboard, shownOf } from '../../src/results/dashboard.ts'
import type { Group } from '../../src/results/groups.ts'
import { runProgress } from '../../src/results/progress.ts'
import { runBusinessesAction } from '../actions.ts'
import { GroupedGrid } from '../b/[business]/grouped-grid.tsx'

const POLL_MS = 1500
const ALL = 'all'

const liveRun = (row: BusinessRow) => row.run?.state === 'queued' || row.run?.state === 'running'

/** A business's head, on one line: its name (to its page) and account, then its score, its last run and its own Run. */
function GroupHead({ row, login, now, run }: { row: BusinessRow; login: string; now: number; run: (slugs: string[]) => void }) {
  const Play = useIcon('play')
  const live = liveRun(row)
  return (
    <>
      <Link
        href={`/b/${row.slug}`}
        className="min-w-0 max-w-32 truncate text-body weight-medium text-foreground outline-none hover:underline sm:max-w-none focus-visible:ring-1 focus-visible:ring-focus-ring"
      >
        {row.name}
      </Link>
      <span className="hidden shrink-0 text-caption text-muted-foreground sm:inline">@{login}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-3">
        <span className="text-caption weight-medium tabular-nums text-foreground" title="Passing, of the cells checked or to check">
          {row.coverage === null ? '–' : `${Math.round(row.coverage * 100)}%`}
        </span>
        <span className="hidden whitespace-nowrap text-caption text-muted-foreground sm:inline" data-testid="business-run">
          {!row.run ? 'Not checked yet' : live ? 'Checking…' : row.run.state === 'failed' ? 'Last run failed' : `Checked ${ago(row.run.createdAt, now)}`}
        </span>
        <Button variant="ghost" size="icon-compact" aria-label={`Run checks of ${row.name}`} disabled={live} onClick={() => run([row.slug])}>
          <Play />
        </Button>
      </span>
    </>
  )
}

/** Where the runs stand over the shown businesses: a bar while some fill, else a line. */
function RunStatus({ shown }: { shown: Dashboard }) {
  const live = shown.businesses.filter(liveRun)
  const failing = shown.businesses.reduce((sum, row) => sum + row.failing, 0)
  if (live.length) {
    // Each run's own progress, from 0: cells earlier runs stored don't count.
    const done = live.reduce((sum, row) => sum + (row.run?.progress.done ?? 0), 0)
    const total = live.reduce((sum, row) => sum + (row.run?.progress.total ?? 0), 0)
    const progress = runProgress(live.some(row => row.run?.state === 'running') ? 'running' : 'queued', { done, total })
    const which = live.length === 1 ? live[0]!.name : `${live.length} businesses`
    return (
      <div role="status" data-testid="run-status" className="flex flex-col gap-1.5">
        <Progress value={progress.value} label={`${which} · ${progress.label}`} showValue={progress.value !== null} />
        <span className="text-caption text-muted-foreground">Cells fill in as their checks finish. You can leave this page; the runs go on.</span>
      </div>
    )
  }
  return (
    <p role="status" data-testid="run-status" className="m-0 text-caption text-muted-foreground">
      {shown.businesses.length} {shown.businesses.length === 1 ? 'business' : 'businesses'} · {failing} failing {failing === 1 ? 'cell' : 'cells'}
    </p>
  )
}

interface DashboardTableProps {
  initial: Dashboard
  accounts: { slug: string; login: string }[]
  /** The open cell, `<business>/<asset>:<pack/item>`, lit in the grid. */
  active?: string
  activeItem?: string
}

export function DashboardTable({ initial, accounts, active, activeItem }: DashboardTableProps) {
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const [dashboard, setDashboard] = useState(initial)
  const [pending, startTransition] = useTransition()
  const account = params.get('account') ?? ALL
  const failing = params.get('failing') === '1'
  const shown = shownOf(dashboard, { account: account === ALL ? undefined : account, failing })
  const live = dashboard.businesses.some(liveRun)
  const wasLive = useRef(live)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => setDashboard(initial), [initial])
  useEffect(() => {
    if (wasLive.current && !live) router.refresh()
    wasLive.current = live
    setNow(Date.now())
  }, [live, router])
  useEffect(() => {
    if (!live) return
    const timer = setTimeout(async () => {
      const response = await fetch('/api/dashboard', { cache: 'no-store' }).catch(() => undefined)
      // A failed poll tries again: a new object keeps the effect going.
      if (response?.ok) setDashboard((await response.json()) as Dashboard)
      else setDashboard(current => ({ ...current }))
    }, POLL_MS)
    return () => clearTimeout(timer)
  }, [dashboard, live])

  /** The page with one query parameter changed (none when empty), panes kept. */
  const withParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    const query = next.toString()
    return query ? `${path}?${query}` : path
  }
  const pane = (key: 'cell' | 'item', value: string) => {
    const next = new URLSearchParams(params)
    for (const name of ['cell', 'item', 'run']) next.delete(name)
    next.set(key, value)
    return `${path}?${next}`
  }
  const run = (slugs: string[] | 'all') =>
    startTransition(async () => {
      await runBusinessesAction(slugs)
      router.refresh()
    })
  const filtered = shown.businesses.length < dashboard.businesses.length
  const rows = new Map(dashboard.businesses.map(row => [row.slug, row]))
  const logins = new Map(accounts.map(row => [row.slug, row.login]))
  const groupHead = (group: Group) => {
    const row = rows.get(group.business)
    return row ? <GroupHead row={row} login={logins.get(row.account) ?? row.account} now={now} run={run} /> : null
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-labelledby="table">
      <h2 id="table" className="sr-only">
        Every business
      </h2>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {accounts.length > 1 && (
          <Select
            size="compact"
            value={account}
            onValueChange={next => router.replace(withParam('account', next && next !== ALL ? String(next) : ''), { scroll: false })}
          >
            <Select.Trigger variant="bordered" aria-label="Account" className="w-48" />
            <Select.Content>
              <Select.Item value={ALL}>Every account</Select.Item>
              {accounts.map(row => (
                <Select.Item key={row.slug} value={row.slug}>
                  @{row.login}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        )}
        <Checkbox
          size="compact"
          label="Failing only"
          checked={failing}
          onCheckedChange={on => router.replace(withParam('failing', on ? '1' : ''), { scroll: false })}
        />
        <Button
          variant="primary"
          size="compact"
          className="ml-auto"
          loading={pending}
          disabled={shown.businesses.every(liveRun) || shown.businesses.length === 0}
          onClick={() => run(filtered ? shown.businesses.map(row => row.slug) : 'all')}
        >
          {filtered ? `Run checks of ${shown.businesses.length}` : 'Run checks'}
        </Button>
      </div>
      <RunStatus shown={shown} />
      {shown.business.assets.length > 0 ? (
        <GroupedGrid
          business={shown.business}
          packs={shown.packs}
          cells={shown.cells}
          groups={shown.groups}
          groupHead={groupHead}
          workers={[]}
          active={active}
          activeItem={activeItem}
          onOpenCell={cell => router.push(pane('cell', `${cell.asset}:${cell.item}`), { scroll: false })}
          onOpenItem={item => router.push(pane('item', item), { scroll: false })}
          fixDisabled
          fixDisabledReason="Fix runs start from your machine, once it is connected (a later phase)."
          now={now}
          className="min-h-[24rem] flex-1"
        />
      ) : (
        <p className="m-0 text-body text-muted-foreground">{failing ? 'Nothing failing here.' : 'No business here yet.'}</p>
      )}
    </section>
  )
}
