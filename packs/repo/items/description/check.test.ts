import { expect, test } from 'bun:test'
import { githubOutcome } from '../../fixtures/gh.ts'

const state = async (description: string | null) => (await githubOutcome(import.meta.dir, { description })).state

test('a one-line description of what the repo is passes', async () => {
  expect(await state('Standards as packs of checks and recipes, and a CLI that checks sites against them')).toBe('pass')
})

test('a missing, short or too long description, or one ending in a period, fails', async () => {
  for (const description of [null, 'Website', 'x'.repeat(30).replace(/x/g, 'word ').slice(0, 120), 'The website of Acme rentals in Bratislava.'])
    expect([description, await state(description)]).toEqual([description, 'fail'])
})

test('junk: a placeholder that fits the length fails', async () => {
  for (const description of [
    'my first repo for testing',
    'test repo, please ignore it',
    'Lorem ipsum dolor sit amet consectetur',
    'placeholder description here',
  ])
    expect([description, await state(description)]).toEqual([description, 'fail'])
})
