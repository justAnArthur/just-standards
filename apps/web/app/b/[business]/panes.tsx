'use client'
// The business page's side panes, as the desktop app's: a cell (its check, result, history and waiver) and an item
// (what it asks, why, its sources and recipe, and its cells). Each has its own URL (`?cell=`, `?item=`); Esc closes
// it, Tab stays inside it, and focus goes back to what opened it.
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Markdown from '@justanarthur/modo-ui/components/data-display/markdown'
import type { Asset, Business, CellStatus, FixRun, LoadedItem, LoadedPack, Result, Worker } from '@justanarthur/modo-ui-standards'
import CellDetail from '@justanarthur/modo-ui-standards/blocks/cell-detail'
import ItemDetail from '@justanarthur/modo-ui-standards/blocks/item-detail'
import Link from 'next/link'
import { Submit } from '../../_ui/submit.tsx'
import { useRouter, useSearchParams } from 'next/navigation'
import { type ReactNode, startTransition, useEffect, useRef, useState } from 'react'
import type { FormResult } from '../../actions.ts'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/** `?key=value` on the current URL, other params kept, the other panes' params dropped. */
export function usePaneHref() {
  const params = useSearchParams()
  return (key: 'cell' | 'item' | 'run' | null, value?: string) => {
    const next = new URLSearchParams(params)
    for (const pane of ['cell', 'item', 'run']) next.delete(pane)
    if (key && value) next.set(key, value)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }
}

/**
 * A pane: labelled, with its own focus loop and Esc to close. `close` is where Esc goes: the page without its panes,
 * unless told (a pack's pane drops `?pack=` too).
 */
export function PaneFrame({ label, close: closeTo, children }: { label: string; close?: string; children: ReactNode }) {
  const router = useRouter()
  const href = usePaneHref()
  const root = useRef<HTMLDivElement>(null)
  const close = closeTo ?? href(null)
  // Esc closes the pane wherever focus is: a waive or a lift re-renders the pane and may drop focus to the body. A
  // menu inside that handles Esc itself stops it before it gets here.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      router.push(close, { scroll: false })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [router, close])
  useEffect(() => {
    // A pane opened from another (an item from a pack) finds focus on the body: the page's main region stands in.
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined
    const first = root.current?.querySelector<HTMLElement>('h2, h1')
    first?.setAttribute('tabindex', '-1')
    first?.focus()
    return () => {
      // On a phone the pane replaced the page and its opener: the page's main region takes focus instead.
      if (opener?.isConnected) opener.focus()
      else document.getElementById('main')?.focus()
    }
  }, [])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps Tab inside and closes on Esc; its controls are the focusable ones.
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto select-text"
      onKeyDown={event => {
        if (event.key !== 'Tab' || !root.current) return
        const stops = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null)
        const [first, last] = [stops[0], stops.at(-1)]
        // The title, focused on open, isn't a tab stop: from it (or from outside the stops) Tab wraps too.
        const outside = !stops.includes(document.activeElement as HTMLElement)
        if (event.shiftKey && (document.activeElement === first || outside)) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && (document.activeElement === last || (outside && document.activeElement !== root.current?.querySelector('h2, h1')))) {
          event.preventDefault()
          first?.focus()
        }
      }}
    >
      {children}
    </div>
  )
}

/** What the item asks for, past its check: severity, kind, sources and the recipe. */
export function StandardInfo({ item, recipe }: { item: LoadedItem; recipe?: string }) {
  const extra = item as LoadedItem & { severity?: string; category?: string; sources?: { title: string; url: string }[] }
  return (
    <div className="flex flex-col gap-6 px-5 pb-5">
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-subtitle text-foreground">Standard</h3>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-body">
          <dt className="text-muted-foreground">Severity</dt>
          <dd className="m-0">
            <Badge size="compact" variant="outline">
              {extra.severity ?? 'should'}
            </Badge>
          </dd>
          <dt className="text-muted-foreground">Pack</dt>
          <dd className="m-0 text-foreground">
            {item.pack} · v{item.version}
          </dd>
          {extra.category && (
            <>
              <dt className="text-muted-foreground">About</dt>
              <dd className="m-0 text-foreground">{extra.category}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Applies to</dt>
          <dd className="m-0 text-foreground">{(item.applies_to as string[]).join(', ')}</dd>
        </dl>
      </section>
      {extra.sources && extra.sources.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-subtitle text-foreground">Sources</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {extra.sources.map(source => (
              <li key={source.url}>
                <a href={source.url} className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
                  {source.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-subtitle text-foreground">Recipe</h3>
        {recipe ? <Markdown className="text-body">{recipe}</Markdown> : <p className="m-0 text-body text-muted-foreground">This item has no recipe.</p>}
      </section>
    </div>
  )
}

export interface CellPaneProps {
  slug: string
  cell: CellStatus
  item: LoadedItem
  pack: LoadedPack
  asset: Asset
  business: Business
  history: Result[]
  failingSince?: string
  /** The run that made the last result. */
  runId?: string
  recipe?: string
  /** Re-checks this cell: this item on this asset. */
  recheck: () => Promise<void>
  waive: (waiver: { reason: string; until?: string }) => Promise<FormResult>
  lift: () => Promise<FormResult>
  /** The member who answers for the asset. */
  owner?: string
  /** Why the cell can't be waived or its waiver lifted here: the item is switched off in the asset's standards. */
  waiveOff?: string
  /** The presets this person can fix the cell with: on their online machines with the repo. */
  fixTargets: { ref: string; name: string; worker: Worker }[]
  /** Why there are none. */
  fixNone?: string
  /** The person's default preset, by name, when it is one of them. */
  defaultFix?: string
  /** Starts a fix with the preset (`machineId:workerId`); answers with the run. */
  fix: (ref: string) => Promise<FormResult & { run?: string }>
  /** The cell's fix runs, newest first, for its timeline. */
  fixRuns: FixRun[]
  /** The time "12m ago" counts from, taken once on the server so both renders agree. */
  now: number
}

export function CellPane({
  slug,
  cell,
  item,
  pack,
  asset,
  business,
  history,
  failingSince,
  runId,
  recipe,
  recheck,
  waive,
  lift,
  waiveOff,
  owner,
  fixTargets,
  fixNone,
  defaultFix,
  fix,
  fixRuns,
  now,
}: CellPaneProps) {
  const router = useRouter()
  const href = usePaneHref()
  const [error, setError] = useState<string>()
  const act = (work: () => Promise<FormResult>) =>
    startTransition(async () => {
      const result = await work()
      setError(result.error)
      if (!result.error) router.refresh()
    })
  return (
    <PaneFrame label={`${item.title} on ${asset.url ?? asset.repo ?? asset.id}`}>
      <CellDetail
        // Waived or lifted, the pane starts over: its Waive form closes.
        key={cell.waiver ? 'waived' : 'open'}
        cell={cell}
        item={item}
        pack={pack}
        asset={asset}
        // The picker starts on the person's default preset: the business's worker, as the kit reads it.
        business={defaultFix ? { ...business, worker: defaultFix } : business}
        workers={fixTargets.map(target => target.worker)}
        history={history}
        fixRuns={fixRuns}
        onRunChange={id => {
          if (id && fixRuns.some(run => run.id === id)) router.push(href('run', id), { scroll: false })
        }}
        now={now}
        fixDisabled={fixTargets.length === 0 || cell.state === 'pass' || cell.run?.state === 'running'}
        fixDisabledReason={
          cell.run?.state === 'running'
            ? 'A fix of this cell is under way.'
            : cell.state === 'pass'
              ? 'It passes: nothing to fix.'
              : (fixNone ?? 'No preset to fix with.')
        }
        onFix={name => {
          const target = fixTargets.find(t => t.name === name)
          if (!target) return
          startTransition(async () => {
            const result = await fix(target.ref)
            setError(result.error)
            if (result.run) router.push(href('run', result.run), { scroll: false })
          })
        }}
        waiveDisabled={Boolean(waiveOff)}
        {...(waiveOff ? { waiveDisabledReason: waiveOff } : {})}
        onWaive={waiver => act(() => waive(waiver))}
        onLiftWaiver={() => act(lift)}
        onRecheck={() => void recheck()}
        onClose={() => router.push(href(null), { scroll: false })}
        className="shrink-0 overflow-visible"
      />
      <div className="flex flex-col gap-2 px-5 pb-6">
        {error && (
          <p role="alert" className="m-0 rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
            {error}
          </p>
        )}
        <p className="m-0 text-body text-foreground">{owner ? `${owner} owns this asset.` : 'Nobody owns this asset yet; pick an owner in the settings.'}</p>
        {failingSince && (
          <p className="m-0 text-body text-foreground">
            Failing since{' '}
            <time dateTime={failingSince} suppressHydrationWarning>
              {new Date(failingSince).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
            .
          </p>
        )}
        {runId && (
          <Link
            href={`/b/${slug}/runs/${runId}`}
            className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
          >
            The run that checked it last
          </Link>
        )}
        <Link
          href={href('item', item.key)}
          scroll={false}
          className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          This item on every asset
        </Link>
      </div>
      <StandardInfo item={item} recipe={recipe} />
    </PaneFrame>
  )
}

export interface ItemPaneProps {
  item: LoadedItem
  pack: LoadedPack
  business: Business
  cells: CellStatus[]
  recipe?: string
  now: number
  /** Re-checks the item on every asset that follows it; none when it can't be (intrusive, or not followed). */
  recheck?: () => Promise<void>
}

export function ItemPane({ item, pack, business, cells, recipe, now, recheck }: ItemPaneProps) {
  const router = useRouter()
  const href = usePaneHref()
  return (
    <PaneFrame label={item.title}>
      <ItemDetail
        item={item}
        pack={pack}
        businesses={[business]}
        status={{ [business.id]: cells }}
        now={now}
        onOpenCell={cell => router.push(href('cell', `${cell.asset}:${cell.item}`), { scroll: false })}
        onClose={() => router.push(href(null), { scroll: false })}
        className="shrink-0 overflow-visible"
      />
      {recheck && (
        <div className="px-5 pb-4">
          <form action={recheck}>
            <Submit variant="secondary" size="compact">
              Re-check on every asset
            </Submit>
          </form>
        </div>
      )}
      <StandardInfo item={item} recipe={recipe} />
    </PaneFrame>
  )
}
