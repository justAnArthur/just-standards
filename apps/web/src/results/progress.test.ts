import { expect, test } from 'bun:test'
import { runProgress } from './progress.ts'

test('the bar is the share of the run’s cells done, as a percentage, not the count', () => {
  expect(runProgress('running', { done: 240, total: 295 })).toEqual({ value: 81, label: 'Checking · 240 of 295 cells' })
  expect(runProgress('running', { done: 0, total: 295 })).toEqual({ value: 0, label: 'Checking · 0 of 295 cells' })
  expect(runProgress('running', { done: 295, total: 295 }).value).toBe(100)
})

test('a queued run, or one whose cells are not known yet, is an indeterminate bar', () => {
  expect(runProgress('queued', { done: 0, total: 10 }).value).toBeNull()
  expect(runProgress('running', { done: 0, total: 0 }).value).toBeNull()
})
