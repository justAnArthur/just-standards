import { afterAll, expect, test } from 'bun:test'
import { psiStub, runPsiItem } from '../../psi-stub.ts'

const field = (lcp: number, inp: number, cls: number) => ({
  metrics: {
    LARGEST_CONTENTFUL_PAINT_MS: { percentile: lcp },
    INTERACTION_TO_NEXT_PAINT: { percentile: inp },
    CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: cls * 100 },
  },
})
const fastLab = {
  categories: { performance: { score: 0.99 } },
  audits: { 'largest-contentful-paint': { numericValue: 900 }, 'cumulative-layout-shift': { numericValue: 0 } },
}
const stub = psiStub({
  'https://good.test/': { loadingExperience: field(1900, 150, 0.03), lighthouseResult: fastLab },
  // a fast, empty lab run beside slow interactions real visitors had
  'https://laggy.test/': { loadingExperience: field(1900, 350, 0.03), lighthouseResult: fastLab },
  // no field data for the page: the origin's is used, not the lab's
  'https://origin.test/': { originLoadingExperience: field(3400, 150, 0.03), lighthouseResult: fastLab },
  // a site outside the Chrome UX Report: a fast lab run is no field measure
  'https://quiet.test/': { lighthouseResult: fastLab },
  // field data with no CLS: PSI can't assess it
  'https://partial.test/': {
    loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1900 }, INTERACTION_TO_NEXT_PAINT: { percentile: 150 } } },
    lighthouseResult: fastLab,
  },
  // field data with no INP: LCP and CLS decide
  'https://no-inp.test/': {
    loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1900 }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 3 } } },
    lighthouseResult: fastLab,
  },
})
afterAll(() => stub.stop())

test('field LCP, INP and CLS within "good" pass', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://good.test/')).toEqual({
    state: 'pass',
    evidence: 'https://good.test/: LCP 1.9 s; INP 150 ms; CLS 0.03; (field, mobile)',
  })
})

test('junk: a perfect lab score does not hide a slow INP in the field', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://laggy.test/')).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('INP 350 ms, over 200 ms'),
  })
})

test("junk: without the page's own field data, the origin's slow LCP still fails", async () => {
  expect(await runPsiItem(import.meta.dir, 'https://origin.test/')).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('LCP 3.4 s, over 2.5 s'),
  })
})

test("junk: a site with no field data never passes on a fast lab run: it can't be assessed, and a person looks", async () => {
  expect(await runPsiItem(import.meta.dir, 'https://quiet.test/')).toMatchObject({
    state: 'manual',
    evidence: expect.stringContaining('no Chrome UX Report field data for the page or its origin'),
  })
})

test('field data without CLS cannot be assessed (PSI, Core Web Vitals)', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://partial.test/')).toMatchObject({
    state: 'manual',
    evidence: expect.stringContaining('the field data has no CLS'),
  })
})

test('field data without INP is judged on LCP and CLS (PSI, Core Web Vitals)', async () => {
  expect(await runPsiItem(import.meta.dir, 'https://no-inp.test/')).toMatchObject({
    state: 'pass',
    evidence: expect.stringContaining('no INP in the field data: LCP and CLS decide'),
  })
})
