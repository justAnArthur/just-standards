import { expect, test } from 'bun:test'
import { githubOutcome } from '../../fixtures/gh.ts'

const POLICY = `# Security policy

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub's private vulnerability reporting
(Security tab → Report a vulnerability), or email security@acme.example. We answer within three working days.
`
const outcome = (files: Record<string, string | { error: string }>, isPrivate = false) => githubOutcome(import.meta.dir, { isPrivate }, files)

test('a SECURITY.md in .github/, the root or docs/ that says how to report passes', async () => {
  for (const path of ['.github/SECURITY.md', 'SECURITY.md', 'docs/SECURITY.md'])
    expect(await outcome({ [path]: POLICY })).toMatchObject({ state: 'pass', evidence: expect.stringContaining(`${path} says how to report`) })
})

test("the owner's default policy in its .github repo counts", async () => {
  const result = await outcome({ 'repos/acme/.github/contents/SECURITY.md': POLICY })
  expect(result).toMatchObject({ state: 'pass', evidence: expect.stringContaining("acme/.github's SECURITY.md (the owner's default)") })
})

test('a public repo with no policy fails', async () => {
  expect(await outcome({})).toMatchObject({ state: 'fail', evidence: expect.stringContaining('has no SECURITY.md') })
})

test('junk: an empty file, a stub, an unfilled template or a policy with no way to report fails', async () => {
  for (const [text, why] of [
    ['', 'is empty'],
    ['# Security\n\nTODO', 'is a stub'],
    ['# Security policy\n\nTo report a vulnerability, email [your security email] and we will get back to you soon after.', 'unfilled'],
    ['# Security policy\n\nWe take security seriously and fix every problem as fast as we can, for all supported versions.', 'names no way to report'],
  ])
    expect(await outcome({ 'SECURITY.md': text as string })).toMatchObject({ state: 'fail', evidence: expect.stringContaining(why as string) })
})

test('a private repo is na', async () => {
  expect(await outcome({}, true)).toMatchObject({ state: 'na', evidence: expect.stringContaining('is private') })
})

test('a policy gh could not read is an error, not a missing file', async () => {
  expect(await outcome({ '.github/SECURITY.md': { error: 'API rate limit exceeded (HTTP 403)' } })).toMatchObject({ state: 'error' })
})
