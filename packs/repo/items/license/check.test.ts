import { expect, test } from 'bun:test'
import { githubOutcome } from '../../fixtures/gh.ts'

const outcome = (spdxId: string | null, isPrivate = false, files: Record<string, string> = {}) =>
  githubOutcome(import.meta.dir, { licenseInfo: spdxId ? { spdxId } : null, isPrivate }, files)
const state = async (...args: Parameters<typeof outcome>) => (await outcome(...args)).state

const PROPRIETARY = `Copyright (c) 2026 Acme s.r.o.

All rights reserved. This software and its source code are proprietary and confidential. No part of it may be copied,
modified or distributed without the written permission of the copyright holder.
`

test('a license GitHub recognises passes, public or private', async () => {
  for (const id of ['MIT', 'Apache-2.0', 'GPL-3.0-or-later']) expect([id, await state(id)]).toEqual([id, 'pass'])
  expect(await state('MIT', true)).toBe('pass')
})

test('a public repo with no license, or one GitHub can’t identify, fails', async () => {
  expect(await state(null)).toBe('fail')
  for (const id of ['NOASSERTION', 'OTHER']) expect([id, await state(id)]).toEqual([id, 'fail'])
})

test('a public repo is not let off by a proprietary LICENSE', async () => {
  const result = await outcome('OTHER', false, { LICENSE: PROPRIETARY })
  expect(result.state).toBe('fail')
  expect(result.evidence).toContain('is public and GitHub reads its license as OTHER')
})

test('a private repo with a proprietary LICENSE naming its holder passes, whichever name the file has', async () => {
  for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']) {
    const result = await outcome('NOASSERTION', true, { [file]: PROPRIETARY })
    expect([file, result.state]).toEqual([file, 'pass'])
    expect(result.evidence).toContain(`its ${file} reserves all rights for Acme s.r.o. (2026)`)
  }
  expect(await state(null, true, { LICENSE: '© 2024-2026 Jane Doe. Proprietary software, not for distribution.' })).toBe('pass')
})

test('a private repo with no license file fails, saying so', async () => {
  const result = await outcome(null, true)
  expect(result.state).toBe('fail')
  expect(result.evidence).toContain('has no LICENSE, LICENSE.md, LICENSE.txt, COPYING at the root')
})

// utegsk/infinity-forwarding-www: private, GitHub's license API answers 404 (graphql: no licenseInfo), the proprietary
// LICENSE naming UTEG is on main
const UTEG = `Copyright (c) 2026 United Technologies Group, s.r.o. (UTEG). All rights reserved.

This software and its source code are proprietary and confidential. No part of it may be
copied, modified, distributed, published, sublicensed or used, in whole or in part, without
the prior written permission of United Technologies Group, s.r.o.
`
test('a private repo whose LICENSE GitHub does not recognise passes on its own LICENSE; missing, the evidence names the branch read', async () => {
  const main = { name: 'main' }
  const found = await githubOutcome(import.meta.dir, { licenseInfo: null, isPrivate: true, defaultBranchRef: main }, { LICENSE: UTEG })
  expect(found).toMatchObject({ state: 'pass', evidence: expect.stringContaining('reserves all rights for United Technologies Group, s.r.o. (UTEG) (2026)') })
  const missing = await githubOutcome(import.meta.dir, { licenseInfo: null, isPrivate: true, defaultBranchRef: main })
  expect(missing.evidence).toContain('at the root of its default branch main (a LICENSE on another branch counts once merged)')
})

test("a LICENSE gh can't read (auth, rate limit) is an error, not a missing file", async () => {
  const result = await githubOutcome(import.meta.dir, { isPrivate: true }, { LICENSE: { error: 'gh: API rate limit exceeded (HTTP 403)' } })
  expect(result).toEqual({
    state: 'error',
    evidence: expect.stringContaining('LICENSE could not be read (gh: API rate limit exceeded (HTTP 403))'),
  })
})

test('junk: a private repo’s empty or placeholder LICENSE fails, saying what is missing', async () => {
  const cases: [string, string][] = [
    ['', 'is empty'],
    ['   \n', 'is empty'],
    ['All rights reserved.', 'names no copyright holder'],
    ['Copyright (c) <year> <copyright holders>\n\nAll rights reserved.', 'names no copyright holder'],
    ['Copyright (c) 2026 [fullname]\n\nAll rights reserved.', 'names no copyright holder'],
    ['Copyright (c) 2026 YOUR NAME. All rights reserved.', 'names no copyright holder'],
    ['TODO: add a license', 'names no copyright holder'],
    ['Copyright (c) 2026 Acme s.r.o.', 'reserves no rights'],
  ]
  for (const [text, problem] of cases) {
    const result = await outcome('OTHER', true, { LICENSE: text })
    expect([text, result.state]).toEqual([text, 'fail'])
    expect(result.evidence).toContain(`its LICENSE ${problem}`)
  }
})
