'use client'
// The hero grid, live: red cells go through a fix run (worker, PR, checking) to a pass, one after another, and a
// click on any red cell starts its own. The closing grid plays the same sample turning green when it comes into view.
import type { ShownState } from '@justanarthur/modo-ui-standards/lib/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Cell } from './cell.tsx'
import type { GridGroup, GridRow, SampleState } from './data.ts'

type LiveState = SampleState | 'checking'

const STEPS: { state: LiveState; ms: number }[] = [
  { state: 'running', ms: 1100 },
  { state: 'pr-open', ms: 1000 },
  { state: 'checking', ms: 900 },
  { state: 'pass', ms: 0 },
]
const LABEL: Record<LiveState, string> = {
  pass: 'Pass',
  fail: 'Fail',
  running: 'Claude Code fixing',
  'pr-open': 'Pull request open',
  checking: 'Checking the preview',
  waived: 'Waived',
  na: 'Not applicable',
}
const LEGEND: LiveState[] = ['pass', 'fail', 'running', 'pr-open', 'checking', 'waived', 'na']
const WORST: LiveState[] = ['fail', 'running', 'pr-open', 'checking', 'waived', 'pass', 'na']
const worst = (states: LiveState[]) => WORST.find(state => states.includes(state)) ?? 'na'

const id = (row: string, item: string) => `${row}|${item}`
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface LiveGridProps {
  groups: GridGroup[]
  rows: GridRow[]
  /** The cells the hero fixes on its own, in order, after load. */
  queue?: { asset: string; item: string }[]
  /** The closing grid: shows every applying cell passed, and plays the turn to green when it comes into view. */
  done?: boolean
}

export function LiveGrid({ groups, rows, queue = [], done = false }: LiveGridProps) {
  const start = useCallback(
    (to: 'sample' | 'done') =>
      Object.fromEntries(
        rows.flatMap(row =>
          row.cells.map(cell => [id(row.name, cell.key), to === 'done' && cell.state !== 'na' && cell.state !== 'waived' ? 'pass' : cell.state]),
        ),
      ) as Record<string, LiveState>,
    [rows],
  )
  const [states, setStates] = useState(() => start(done ? 'done' : 'sample'))
  const [latest, setLatest] = useState<{ asset: string; item: string; label: string } | null>(null)
  const timers = useRef<number[]>([])
  const figure = useRef<HTMLElement>(null)

  const later = (ms: number, run: () => void) => timers.current.push(window.setTimeout(run, ms))

  const fix = useCallback((asset: string, item: string, label: string) => {
    const key = id(asset, item)
    setLatest({ asset, item, label })
    let at = 0
    setStates(current => ({ ...current, [key]: 'running' }))
    for (const [index, step] of STEPS.entries()) {
      at += index === 0 ? 0 : STEPS[index - 1]!.ms
      if (index > 0) later(at, () => setStates(current => ({ ...current, [key]: step.state })))
    }
  }, [])

  // The hero: after load, the queued cells are fixed one after another.
  useEffect(() => {
    if (done || reducedMotion()) return
    let at = 700
    for (const cell of queue) {
      const row = rows.find(candidate => candidate.name === cell.asset)
      const label = row?.cells.find(candidate => candidate.key === cell.item)?.label ?? cell.item
      later(at, () => fix(cell.asset, cell.item, label))
      at += 4200
    }
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [done, queue, rows, fix])

  // The close: when it comes into view, the sample turns green column by column.
  useEffect(() => {
    if (!done || reducedMotion() || !figure.current) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        const sample = start('sample')
        setStates(sample)
        const columns = rows[0]?.cells.map(cell => cell.key) ?? []
        columns.forEach((item, index) =>
          later(500 + index * 70, () =>
            setStates(current => {
              const next = { ...current }
              for (const row of rows) if (next[id(row.name, item)] !== 'na' && next[id(row.name, item)] !== 'waived') next[id(row.name, item)] = 'pass'
              return next
            }),
          ),
        )
      },
      { threshold: 0.6 },
    )
    observer.observe(figure.current)
    const pending = timers.current
    return () => {
      observer.disconnect()
      pending.forEach(clearTimeout)
    }
  }, [done, rows, start])

  const failing = Object.values(states).filter(state => state === 'fail').length
  const total = groups.reduce((sum, group) => sum + group.columns.length, 0)

  const cell = (asset: string, item: string, label: string, state: LiveState) => {
    const ringed = latest?.asset === asset && latest.item === item
    const glyph = <Cell state={state as ShownState | 'na'} />
    if (!done && state === 'fail')
      return (
        <button type="button" className="ls-cell-button" onClick={() => fix(asset, item, label)} aria-label={`${asset}, ${label}: Fail. Start a fix run`}>
          {glyph}
        </button>
      )
    return (
      <span className={ringed ? 'ls-ringed' : undefined} title={`${asset} · ${label}: ${LABEL[state]}`}>
        {glyph}
        <span className="ls-sr">
          {label}: {LABEL[state]}
        </span>
      </span>
    )
  }

  return (
    <figure ref={figure} className={done ? 'ls-grid-figure ls-grid-done' : 'ls-grid-figure'}>
      <div className="ls-grid-head">
        {done ? (
          <figcaption>The same sample grid, once every item that applies passes. Waivers stay visible.</figcaption>
        ) : (
          <>
            <figcaption>
              Sample grid: {rows.length} assets against {total} items of {groups.length} packs
              <span className="ls-grid-cut-3">, the first three shown at this width</span>
              <span className="ls-grid-cut-2">, each pack folded to its worst cell at this width</span>. Click a red cell to fix it.
            </figcaption>
            <ul className="ls-legend" aria-label="Cell states">
              {LEGEND.map(state => (
                <li key={state}>
                  <Cell state={state} size="small" />
                  {LABEL[state]}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="ls-grid-scroll">
        <table className="ls-grid">
          <colgroup>
            <col className="ls-col-asset" />
            {groups.map((group, at) => [
              <col key={group.pack} span={group.columns.length} data-at={at} />,
              <col key={`${group.pack}-gap`} className="ls-col-gap" data-at={at} />,
            ])}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="ls-grid-corner">
                <span className="ls-sr">Asset</span>
              </th>
              {groups.map((group, at) => [
                <th key={group.pack} scope="colgroup" colSpan={group.columns.length} className="ls-grid-pack" data-at={at}>
                  {group.title}
                </th>,
                <td key={`${group.pack}-gap`} className="ls-grid-gap" data-at={at} />,
              ])}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const active = !done && latest?.asset === row.name
              return (
                <tr key={row.name} className={active ? 'ls-grid-active' : undefined} data-kind={row.kind}>
                  <th scope="row">
                    <span className="ls-grid-asset">{row.name}</span>
                    <span className="ls-grid-kind">
                      {active && latest ? `${LABEL[states[id(latest.asset, latest.item)]!]} · ${latest.label}` : row.kind === 'webapp' ? 'web app' : row.kind}
                    </span>
                  </th>
                  {row.cells.map((item, index) => {
                    const pack = item.key.split('/')[0]
                    const at = groups.findIndex(group => group.pack === pack)
                    const last = row.cells[index + 1]?.key.split('/')[0] !== pack
                    return [
                      <td key={item.key} data-at={at}>
                        {cell(row.name, item.key, item.label, states[id(row.name, item.key)]!)}
                      </td>,
                      last && <td key={`${pack}-gap`} className="ls-grid-gap" data-at={at} />,
                    ]
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        <table className="ls-grid-compact">
          <thead>
            <tr>
              <th scope="col">
                <span className="ls-sr">Asset</span>
              </th>
              {groups.map(group => (
                <th key={group.pack} scope="col">
                  {group.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.name} className={!done && latest?.asset === row.name ? 'ls-grid-active' : undefined}>
                <th scope="row">{row.name}</th>
                {groups.map(group => {
                  const own = row.cells.filter(item => item.key.startsWith(`${group.pack}/`))
                  const state = worst(own.map(item => states[id(row.name, item.key)]!))
                  const red = own.find(item => states[id(row.name, item.key)] === 'fail')
                  return (
                    <td key={group.pack}>{red ? cell(row.name, red.key, red.label, state) : cell(row.name, own[0]?.key ?? group.pack, group.title, state)}</td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!done && (
        <p className="ls-grid-live" aria-live="polite">
          {latest ? (
            <>
              <b>{latest.asset}</b> · {latest.label}: {LABEL[states[id(latest.asset, latest.item)]!]}
            </>
          ) : (
            'Every red cell is a fix run waiting to start.'
          )}
          <span className="ls-muted"> · {failing} to fix</span>
        </p>
      )}
    </figure>
  )
}
