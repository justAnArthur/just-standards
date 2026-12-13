/*!
 * The grid by business, after @justanarthur/modo-ui-standards' BusinessGrid (MIT, its 0.5.0 block): the same head,
 * cells, legend and fix bar, with the rows grouped by business (its repo, then its websites) instead of by kind. One
 * business's page draws one group; the table of every business, one per business.
 */

'use client'

import Button from '@justanarthur/modo-ui/components/actions/button'
import Card from '@justanarthur/modo-ui/components/containers/card'
import Checkbox from '@justanarthur/modo-ui/components/inputs/checkbox'
import Popover from '@justanarthur/modo-ui/components/overlays/popover'
import Tooltip from '@justanarthur/modo-ui/components/overlays/tooltip'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { SURFACE_BG } from '@justanarthur/modo-ui/lib/surface-classes'
import { useSurface } from '@justanarthur/modo-ui/lib/surface-context'
import { useControllableState } from '@justanarthur/modo-ui/lib/use-controllable-state'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import {
  type Asset,
  type Business,
  type CellStatus,
  KIND_LABEL,
  type LoadedPack,
  SHOWN_STATES,
  STATE_LABEL,
  type Worker,
} from '@justanarthur/modo-ui-standards'
import CoverageMeter from '@justanarthur/modo-ui-standards/components/status/coverage-meter'
import StateCell from '@justanarthur/modo-ui-standards/components/status/state-cell'
import WorkerPicker from '@justanarthur/modo-ui-standards/components/workers/worker-picker'
import { adoptedVersion, assetName, cellKey, cellsOfPack, coverageOf, itemsOf, shownState } from '@justanarthur/modo-ui-standards/lib/cells'
import { forwardRef, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { Group } from '../../../../src/results/groups.ts'

const isRed = (cell: CellStatus) => shownState(cell) === 'fail'

/** Which of a business's cells for one item speaks for it on its one row: the worst. */
const WORST_FIRST = ['fail', 'error', 'running', 'checking', 'pr-open', 'stale', 'unchecked', 'pass-older', 'waived', 'pass']
const rank = (cell: CellStatus) => {
  const at = WORST_FIRST.indexOf(shownState(cell))
  return at === -1 ? WORST_FIRST.length : at
}
const worstOf = (cells: CellStatus[]) => cells.reduce<CellStatus | undefined>((worst, cell) => (!worst || rank(cell) < rank(worst) ? cell : worst), undefined)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The groups with their assets, in order; assets no group names go last, in a group of their own. */
function rowsOf(assets: Asset[], groups: Group[]) {
  const byId = new Map(assets.map(asset => [asset.id, asset]))
  const rows = groups
    .map(group => ({ group, assets: group.assets.map(id => byId.get(id)).filter(asset => asset !== undefined) }))
    .filter(row => row.assets.length)
  const placed = new Set(rows.flatMap(row => row.assets.map(asset => asset.id)))
  const rest = assets.filter(asset => !placed.has(asset.id))
  if (rest.length) rows.push({ group: { business: '', name: 'Other assets', assets: rest.map(asset => asset.id) }, assets: rest })
  return rows
}

const HEAD_BUTTON =
  'cursor-pointer select-none rounded-lg outline-none transition-colors duration-fast hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-focus-ring'

interface HeadProps extends HTMLAttributes<HTMLElement> {
  onOpen?: () => void
  active: boolean
  label?: string
  className: string
  buttonClassName: string
}

/** A head's label: a button that opens what it names when there is a handler, else plain text. */
const Head = forwardRef<HTMLElement, HeadProps>(({ onOpen, active, label, className, buttonClassName, ...props }, ref) => {
  if (!onOpen) return <span ref={ref} {...props} className={className} />
  return (
    <button
      ref={ref as Ref<HTMLButtonElement>}
      type="button"
      {...props}
      aria-label={label}
      aria-current={active || undefined}
      onClick={onOpen}
      className={cn(className, HEAD_BUTTON, buttonClassName, active && 'bg-active text-foreground')}
    />
  )
})

function Legend() {
  const Info = useIcon('info')
  return (
    <Popover>
      <Popover.Trigger
        openOnHover
        delay={150}
        render={
          <Button variant="ghost" size="icon-compact" aria-label="Legend">
            <Info />
          </Button>
        }
      />
      <Popover.Content className="gap-3">
        <Popover.Title>Legend</Popover.Title>
        <ul className="flex flex-col gap-2">
          {SHOWN_STATES.map(state => (
            <li key={state} className="flex items-center gap-2 text-caption text-foreground">
              <StateCell.Glyph state={state} size="small" worker="sonnet-fixer" />
              {STATE_LABEL[state]}
            </li>
          ))}
          <li className="flex items-center gap-2 text-caption text-foreground">
            <span className="flex size-4 items-center justify-center">
              <span className="size-1 rounded-full bg-border" />
            </span>
            Doesn't apply
          </li>
        </ul>
        <Popover.Description>
          Each business is its repo and its websites. ⌘- or Shift-click failing cells in one business, or tick an asset's or the business's box, to fix them in
          one run.
        </Popover.Description>
      </Popover.Content>
    </Popover>
  )
}

interface GroupedGridProps {
  business: Business
  packs: LoadedPack[]
  cells: CellStatus[]
  /** The rows by business, from the grid: each business's repo, then its websites. */
  groups: Group[]
  /** More for a group's head row, after its name: where the business stands, its last run, a way to run it. */
  groupHead?: (group: Group) => ReactNode
  /** One row per business: its repo's and websites' cells on one line, the worst where two assets share an item. */
  flat?: boolean
  workers: Worker[]
  selected?: string[]
  defaultSelected?: string[]
  onSelectedChange?: (keys: string[]) => void
  /** The key of the cell open in the drawer: its row and column head are lit. */
  active?: string
  onOpenCell?: (cell: CellStatus) => void
  onOpenItem?: (item: string) => void
  activeItem?: string
  onFix?: (cells: CellStatus[], worker: string) => void
  fixDisabled?: boolean
  fixDisabledReason?: string
  now?: number
  className?: string
}

/**
 * Assets as rows, grouped by business (its repo, then its websites), against the items of the packs followed as
 * columns. Each row says its kind, since repo and website items differ; a cell no pack of its business has is blank.
 *
 * Picking works within one business, since its fixes run in its repo: ⌘- or Shift-press failing cells, tick an
 * asset's box for its failing cells, or the business's box for all of the business's. Picking in another business
 * starts the selection over.
 */
export function GroupedGrid({
  business,
  packs,
  cells,
  groups: grouped,
  groupHead,
  flat = false,
  workers,
  selected,
  defaultSelected = [],
  onSelectedChange,
  active,
  onOpenCell,
  onOpenItem,
  activeItem,
  onFix,
  fixDisabled = false,
  fixDisabledReason,
  now = Date.now(),
  className,
}: GroupedGridProps) {
  const [picked, setPicked] = useControllableState(selected, defaultSelected, onSelectedChange)
  const surface = SURFACE_BG[useSurface()]
  const byKey = new Map(cells.map(cell => [cellKey(cell.asset, cell.item), cell]))
  const columns = packs.map(pack => ({ pack, items: itemsOf(business, pack) })).filter(({ items }) => items.length)
  const itemCount = columns.reduce((sum, { items }) => sum + items.length, 0)
  const groups = rowsOf(business.assets, grouped)
  const groupOf = new Map(groups.flatMap((group, index) => group.assets.map(asset => [asset.id, index])))
  const pickedCells = picked.map(key => byKey.get(key)).filter(cell => cell !== undefined)
  const pickedGroup = pickedCells[0] ? groupOf.get(pickedCells[0].asset) : undefined
  const pickedAssets = business.assets.filter(asset => pickedCells.some(cell => cell.asset === asset.id))
  // "3 failing on www.camasys.com", or "5 failing in camasys" when they span the business's assets.
  const pickedOn = pickedAssets.length === 1 ? `on ${assetName(pickedAssets[0]!)}` : pickedGroup !== undefined && `in ${groups[pickedGroup]!.group.name}`
  const [activeAsset, activeCellItem] = active?.split(':') ?? []
  const litItem = activeItem ?? activeCellItem

  const redOf = (assets: string[]) => cells.filter(cell => assets.includes(cell.asset) && isRed(cell))
  const keysOf = (red: CellStatus[]) => red.map(cell => cellKey(cell.asset, cell.item))

  /** Adds keys to the picks, or starts them over when they're in another business. */
  function pick(asset: string, keys: string[]) {
    if (pickedGroup !== undefined && pickedGroup !== groupOf.get(asset)) return setPicked(keys)
    setPicked([...picked.filter(key => !keys.includes(key)), ...keys])
  }
  const unpick = (keys: string[]) => setPicked(picked.filter(key => !keys.includes(key)))

  function press(cell: CellStatus, event: MouseEvent<HTMLButtonElement>) {
    if (!(event.metaKey || event.ctrlKey || event.shiftKey) || !isRed(cell)) return onOpenCell?.(cell)
    const key = cellKey(cell.asset, cell.item)
    if (picked.includes(key)) return unpick([key])
    pick(cell.asset, [key])
  }

  /** A box over failing cells: ticked when all are picked, part-ticked when some are. */
  const boxOf = (red: CellStatus[], label: string, asset: string) => {
    const keys = keysOf(red)
    const pickedHere = keys.filter(key => picked.includes(key)).length
    return (
      <Checkbox
        size="compact"
        aria-label={label}
        checked={pickedHere === keys.length}
        indeterminate={pickedHere > 0 && pickedHere < keys.length}
        onCheckedChange={on => (on ? pick(asset, keys) : unpick(keys))}
      />
    )
  }

  const sticky = cn('sticky border-border', surface)
  const itemEdge = (pack: number, index: number, count: number) =>
    cn(index === 0 && 'pl-2.5', index === 0 && pack > 0 && 'border-l', index === count - 1 && 'pr-2.5')

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col gap-3', className)}>
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-subtitle text-foreground">Assets × pack items</span>
        <span className="text-caption text-muted-foreground">
          {itemCount} items from {plural(columns.length, 'pack')} over {plural(business.assets.length, 'asset')} in{' '}
          {plural(groups.length, 'business', 'businesses')}
        </span>
        <Legend />
        {pickedCells.length > 0 && pickedOn && (
          <span className="ml-auto flex flex-wrap items-center gap-3">
            <span className="text-body text-foreground">
              {pickedCells.length} failing {pickedOn}
            </span>
            {workers.length === 0 ? (
              // No worker to name: a plain Fix N, off, with the reason, never "Fix N with undefined".
              <Tooltip content={fixDisabledReason ?? 'No worker to fix with yet.'}>
                <span tabIndex={0} className="inline-flex rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-focus-ring">
                  <Button variant="primary" size="compact" disabled>
                    {pickedCells.length > 1 ? `Fix ${pickedCells.length}` : 'Fix'}
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <WorkerPicker
                workers={workers}
                defaultValue={business.worker}
                count={pickedCells.length}
                size="compact"
                onFix={worker => onFix?.(pickedCells, worker)}
                disabled={fixDisabled}
                disabledReason={fixDisabledReason}
              />
            )}
            <Button variant="ghost" size="compact" onClick={() => setPicked([])}>
              Clear
            </Button>
          </span>
        )}
      </div>

      <Card border="outlined" className="min-h-0 pb-0">
        <div className="min-h-0 overflow-auto">
          <table className="w-max min-w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th
                  scope="col"
                  rowSpan={2}
                  className={cn(
                    sticky,
                    'top-0 left-0 z-30 min-w-52 border-r border-b pr-3 pl-4 text-left align-bottom text-caption weight-normal text-muted-foreground',
                  )}
                >
                  <span className="flex h-9 items-center">{flat ? 'Business' : 'Business and asset'}</span>
                </th>
                {columns.map(({ pack, items }, index) => {
                  const coverage = coverageOf(cellsOfPack(cells, pack.id))
                  return (
                    <th
                      key={pack.id}
                      scope="colgroup"
                      colSpan={items.length}
                      className={cn(sticky, 'top-0 z-20 h-9 px-3 text-left text-body weight-normal', index > 0 && 'border-l')}
                    >
                      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
                        <span className="weight-semibold text-foreground">{pack.title}</span>
                        <span className="text-caption text-muted-foreground">
                          v{adoptedVersion(business, pack)}
                          {coverage.value !== null && ` · ${Math.round(coverage.value * 100)}%`}
                        </span>
                      </span>
                    </th>
                  )
                })}
                <th
                  scope="col"
                  rowSpan={2}
                  className={cn(
                    sticky,
                    'top-0 z-20 w-full min-w-32 border-b pr-4 pl-3 text-left align-bottom text-caption weight-normal text-muted-foreground',
                  )}
                >
                  <span className="flex h-9 items-center">Coverage</span>
                </th>
              </tr>
              <tr>
                {columns.flatMap(({ items }, pack) =>
                  items.map((item, index) => (
                    <th key={item.key} scope="col" className={cn(sticky, 'top-9 z-20 border-b p-0 align-bottom', itemEdge(pack, index, items.length))}>
                      {!onOpenItem && (
                        <span className="sr-only">
                          {item.title} v{item.version}
                        </span>
                      )}
                      <span className={cn('flex w-7 justify-center', onOpenItem && 'pb-1')}>
                        <Tooltip content={`${item.title} · v${item.version}`} side="top">
                          {/* Spacing is logical: in vertical writing px (padding-inline) is the top and bottom. */}
                          <Head
                            onOpen={onOpenItem && (() => onOpenItem(item.key))}
                            active={activeItem === item.key}
                            label={`${item.title} v${item.version}`}
                            className={cn(
                              'block max-h-32 rotate-180 truncate px-2 text-caption weight-normal [writing-mode:vertical-rl]',
                              litItem === item.key ? 'text-foreground' : 'text-muted-foreground',
                            )}
                            buttonClassName="py-1"
                          >
                            <span aria-hidden>
                              {item.label ?? item.title} <span className="text-micro">v{item.version}</span>
                            </span>
                          </Head>
                        </Tooltip>
                      </span>
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {flat &&
                groups.map(({ group: head, assets }, group) => {
                  const ids = assets.map(asset => asset.id)
                  const groupRed = redOf(ids)
                  const groupCells = cells.filter(cell => ids.includes(cell.asset))
                  const lit = activeAsset !== undefined && ids.includes(activeAsset)
                  const fill = cn('group-hover/row:bg-hover', lit && 'bg-hover')
                  const divider = group < groups.length - 1 && 'border-b'
                  return (
                    <tr
                      key={`business:${head.business || head.name}`}
                      className="group/row"
                      data-testid="business-row"
                      data-business={head.business || undefined}
                    >
                      <th scope="row" className={cn(sticky, 'left-0 z-10 border-r p-0 text-left weight-normal', divider)}>
                        <span className={cn(fill, 'flex h-10 max-w-72 items-center gap-2 whitespace-nowrap pr-3 pl-4 sm:max-w-none')}>
                          {groupRed.length > 0 ? (
                            boxOf(groupRed, `Pick the ${groupRed.length} failing cells in ${head.name}`, assets[0]!.id)
                          ) : (
                            <span aria-hidden className="size-4 shrink-0" />
                          )}
                          {groupHead ? groupHead(head) : <span className="truncate text-body weight-medium text-foreground">{head.name}</span>}
                        </span>
                      </th>
                      {columns.flatMap(({ items }, pack) =>
                        items.map((item, index) => {
                          const cell = worstOf(groupCells.filter(cell => cell.item === item.key))
                          const asset = cell && assets.find(asset => asset.id === cell.asset)
                          return (
                            <td
                              key={item.key}
                              className={cn(fill, activeItem === item.key && 'bg-hover', 'border-border p-0', divider, itemEdge(pack, index, items.length))}
                            >
                              <div className="flex h-10 w-7 items-center justify-center">
                                {cell && asset ? (
                                  <StateCell
                                    cell={cell}
                                    asset={assetName(asset)}
                                    selected={picked.includes(cellKey(cell.asset, cell.item))}
                                    onClick={event => press(cell, event)}
                                    now={now}
                                  />
                                ) : (
                                  <span aria-hidden className="size-1 rounded-full bg-border" />
                                )}
                              </div>
                            </td>
                          )
                        }),
                      )}
                      <td className={cn(fill, 'border-border py-0 pr-4 pl-3 text-body', divider)}>
                        <CoverageMeter value={coverageOf(groupCells).value} label={`${head.name} coverage`} />
                      </td>
                    </tr>
                  )
                })}
              {!flat &&
                groups.map(({ group: head, assets }, group) => {
                  const groupRed = redOf(assets.map(asset => asset.id))
                  return [
                    <tr key={`business:${head.business || head.name}`} data-testid="business-row" data-business={head.business || undefined}>
                      <th scope="rowgroup" className={cn(sticky, 'left-0 z-10 border-r p-0 text-left weight-normal', group > 0 && 'border-t')}>
                        {/* One line: the name (or the caller's head) on the left, what it adds after it. */}
                        <span className="flex h-10 max-w-72 items-center gap-2 whitespace-nowrap pr-3 pl-4 sm:max-w-none">
                          {groupRed.length > 0 ? (
                            boxOf(groupRed, `Pick the ${groupRed.length} failing cells in ${head.name}`, assets[0]!.id)
                          ) : (
                            <span aria-hidden className="size-4 shrink-0" />
                          )}
                          {groupHead ? groupHead(head) : <span className="truncate text-body weight-medium text-foreground">{head.name}</span>}
                        </span>
                      </th>
                      {/* The rest of the head row is one empty span: the cells are on the asset rows under it. */}
                      <td colSpan={columns.reduce((sum, { items }) => sum + items.length, 0) + 1} className={cn('border-border', group > 0 && 'border-t')} />
                    </tr>,
                    ...assets.map((asset, index) => {
                      const red = redOf([asset.id])
                      const rowCells = cells.filter(cell => cell.asset === asset.id)
                      const fill = cn('group-hover/row:bg-hover', activeAsset === asset.id && 'bg-hover')
                      // The next business's head draws the line between businesses.
                      const divider = index < assets.length - 1 && 'border-b'
                      return (
                        <tr key={asset.id} className="group/row" data-kind={asset.kind}>
                          <th scope="row" className={cn(sticky, 'left-0 z-10 border-r p-0 text-left weight-normal', divider)}>
                            <div className={cn(fill, 'flex h-9 items-center gap-2 whitespace-nowrap pr-3 pl-8')}>
                              {red.length > 0 ? (
                                boxOf(red, `Pick the ${red.length} failing cells on ${assetName(asset)}`, asset.id)
                              ) : (
                                <span aria-hidden className="size-4 shrink-0" />
                              )}
                              <span className="max-w-36 truncate text-body text-foreground sm:max-w-none" title={assetName(asset)}>
                                {assetName(asset)}
                              </span>
                              <span className="rounded-md border border-border px-1.5 text-caption text-muted-foreground">{KIND_LABEL[asset.kind]}</span>
                              {asset.stack && <span className="ml-auto text-caption text-muted-foreground">{asset.stack}</span>}
                            </div>
                          </th>
                          {columns.flatMap(({ items }, pack) =>
                            items.map((item, index) => {
                              const cell: CellStatus = byKey.get(cellKey(asset.id, item.key)) ?? {
                                asset: asset.id,
                                item: item.key,
                                title: item.title,
                                state: 'unchecked',
                              }
                              return (
                                <td
                                  key={item.key}
                                  className={cn(fill, activeItem === item.key && 'bg-hover', 'border-border p-0', divider, itemEdge(pack, index, items.length))}
                                >
                                  <div className="flex h-9 w-7 items-center justify-center">
                                    {byKey.has(cellKey(asset.id, item.key)) ? (
                                      <StateCell
                                        cell={cell}
                                        asset={assetName(asset)}
                                        selected={picked.includes(cellKey(asset.id, item.key))}
                                        onClick={event => press(cell, event)}
                                        now={now}
                                      />
                                    ) : (
                                      <span aria-hidden className="size-1 rounded-full bg-border" />
                                    )}
                                  </div>
                                </td>
                              )
                            }),
                          )}
                          <td className={cn(fill, 'border-border py-0 pr-4 pl-3 text-body', divider)}>
                            <CoverageMeter value={coverageOf(rowCells).value} label={`${assetName(asset)} coverage`} />
                          </td>
                        </tr>
                      )
                    }),
                  ]
                })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
