import { expect, test } from 'bun:test'
import { githubOutcome } from '../../fixtures/gh.ts'

const state = async (spdxId: string | null) => (await githubOutcome(import.meta.dir, { licenseInfo: spdxId ? { spdxId } : null })).state

test('a license GitHub recognises passes', async () => {
  for (const id of ['MIT', 'Apache-2.0', 'GPL-3.0-or-later']) expect([id, await state(id)]).toEqual([id, 'pass'])
})

test('no license fails', async () => {
  expect(await state(null)).toBe('fail')
})

test('junk: a stub LICENSE file GitHub can’t identify (NOASSERTION, OTHER) fails', async () => {
  for (const id of ['NOASSERTION', 'OTHER']) expect([id, await state(id)]).toEqual([id, 'fail'])
})
