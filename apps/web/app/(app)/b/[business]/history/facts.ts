// How the history reads: rates in whole percent, their change in points, days in UTC (formatted on the server, so the
// page hydrates as it rendered).
import type { RunPoint } from '../../../../../src/results/index.ts'

export const percent = (rate: number) => `${Math.round(rate * 100)}%`

export function changeText(change: number | undefined): string {
  if (change === undefined) return 'First run: no trend yet'
  if (change === 0) return 'No change since the previous run'
  const points = Math.abs(change) === 1 ? 'point' : 'points'
  return `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} ${points} since the previous run`
}

export const day = (date: Date) => date.toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' })

/** A sparkline's name: what it shows, and every point of it, oldest first. */
export const trendLabel = (what: string, series: RunPoint[]) =>
  `${what} over the last ${series.length === 1 ? 'run' : `${series.length} runs`}, oldest first: ${series.map(p => percent(p.rate)).join(', ')}`

export function failingFor(days: number, since: Date): string {
  const length = days === 0 ? 'less than a day' : days === 1 ? '1 day' : `${days} days`
  return `Failing for ${length}, since ${day(since)}`
}
