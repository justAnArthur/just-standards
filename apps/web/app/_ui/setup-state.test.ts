import { expect, test } from 'bun:test'
import { setupProgress, setupStates } from './setup-state.ts'

const fresh = { repos: 0, packsPicked: false, ran: false }

test('a fresh business starts at its repos; connecting a machine is later', () => {
  expect(setupStates(fresh)).toEqual({ repos: 'current', standards: 'todo', details: 'todo', machine: 'later', run: 'todo' })
  expect(setupProgress(setupStates(fresh))).toEqual({ done: 0, of: 4 })
})

test('the steps go in order, and the details can be put off', () => {
  expect(setupStates({ ...fresh, repos: 2 }).standards).toBe('current')
  expect(setupStates({ ...fresh, repos: 2, packsPicked: true }).details).toBe('current')
  const skipped = setupStates({ ...fresh, repos: 2, packsPicked: true, details: 'skipped' })
  expect(skipped).toMatchObject({ details: 'skipped', run: 'current' })
  expect(setupProgress(skipped)).toEqual({ done: 3, of: 4 })
  expect(setupStates({ ...fresh, repos: 2, packsPicked: true, details: 'done' })).toMatchObject({ details: 'done', run: 'current' })
})

test('a step left undone stays current even when a later one is done', () => {
  expect(setupStates({ ...fresh, packsPicked: true, details: 'done' })).toMatchObject({ repos: 'current', standards: 'done' })
})

test('a run started finishes setup', () => {
  const states = setupStates({ ...fresh, repos: 1, packsPicked: true, details: 'done', ran: true })
  expect(setupProgress(states)).toEqual({ done: 4, of: 4 })
})
