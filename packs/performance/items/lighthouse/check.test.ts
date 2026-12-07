import { afterAll, expect, test } from 'bun:test'
import { psiStub, runPsiItem } from '../../psi-stub.ts'

const lab = (score: number | null) => ({ lighthouseResult: { categories: { performance: { score } } } })
const stub = psiStub({ 'https://fast.test/': lab(0.94), 'https://slow.test/': lab(0.55), 'https://broken.test/': lab(null) })
afterAll(() => stub.stop())

test('a score of 90 or more passes', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://fast.test/')).toEqual({ state: 'pass', evidence: 'https://fast.test/: Lighthouse performance 94' })
})

test('junk: a slow page fails, and a run without a score is no pass', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://slow.test/')).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('performance 55, under 90'),
  })
  expect(await runPsiItem(import.meta.dir, 'https://broken.test/')).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('no Lighthouse performance score'),
  })
})
