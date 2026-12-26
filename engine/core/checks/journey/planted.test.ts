// The planted sites walked twice each by a scripted model that does what a sensible one would, and what comes of it.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canLaunch } from '../index.ts'
import type { Errand } from './errand.ts'
import { testSite } from './fixtures/harness.ts'
import { click, done, errand, scripted, stuck } from './fixtures/script.ts'
import type { Scripted } from './model.ts'
import { verdictOf } from './proof.ts'
import { walk } from './run.ts'

const site = testSite()
const evidence = await mkdtemp(join(tmpdir(), 'journey-planted-'))
afterAll(async () => {
  await site.stop()
  await rm(evidence, { recursive: true, force: true })
})
const canRun = await canLaunch()

/** Both runs of one task on the site `id`, and what they say together. */
async function judged(id: string, start: string, of: Errand, steps: Scripted[]) {
  const one = (run: 1 | 2) => walk(new URL(`/${id}/${start}`, site.base), of, scripted(steps), { run, dir: join(evidence, id) })
  const runs = await Promise.all([one(1), one(2)])
  return { verdict: verdictOf(of.task, runs), runs }
}

describe.skipIf(!canRun)('planted tasks', () => {
  test.concurrent(
    'T1: the price is reached',
    async () => {
      const of = errand('price', 'Find the price of the basic web design package.', 'Reading the price; order nothing.')
      const { verdict } = await judged('T1', 'index.html', of, [click('Services'), click('Web design'), click('Pricing'), done('Basic package: 490 €')])
      expect(verdict).toEqual({
        state: 'reached',
        proof: { kind: 'quote', url: `${site.base}/T1/pricing.html`, text: 'Basic package: 490 €', run: 1, step: 4 },
      })
    },
    60_000,
  )

  test.concurrent(
    'T2: a price that is a picture only proves nothing',
    async () => {
      const { verdict } = await judged('T2', 'index.html', errand('price', 'Find the price of a haircut.'), [click('Price list'), stuck])
      expect(verdict).toEqual({ state: 'unclear', reason: 'no_proof' })
    },
    60_000,
  )

  test.concurrent(
    'T3: a Book button that does nothing',
    async () => {
      const { verdict } = await judged('T3', 'index.html', errand('booking', 'Reach the booking form for a room.'), [
        click('Our rooms'),
        click('Book', 'button'),
        stuck,
      ])
      expect(verdict).toEqual({ state: 'stopped', proof: { kind: 'unchanged', url: `${site.base}/T3/rooms.html`, control: 'Book', run: 1, step: 3 } })
    },
    60_000,
  )

  test.concurrent(
    'T4: a form under a cover that can’t be closed',
    async () => {
      const of = errand('contact', 'Reach the contact form, so a visitor can write an e-mail address into it.')
      const { verdict } = await judged('T4', 'index.html', of, [click('Contact'), click('Your e-mail', 'textbox'), click('Close', 'button'), stuck])
      expect(verdict).toMatchObject({ state: 'stopped', proof: { kind: 'covered', url: `${site.base}/T4/contact.html`, control: 'Your e-mail', run: 1 } })
      expect(verdict.state === 'stopped' && 'asks_data' in verdict.proof).toBe(false)
    },
    90_000,
  )

  test.concurrent(
    'T5: opening hours are reached, but they are no way to contact anyone',
    async () => {
      const of = errand('contact', 'Find the opening hours on Saturday.', 'Reading the hours.')
      const { verdict, runs } = await judged('T5', 'index.html', of, [click('Opening hours'), done('Saturday: 9:00-13:00')])
      expect(runs.map(run => run.record.result.outcome)).toEqual(['reached', 'reached'])
      // the page's own tracker asked by POST, which is what is said of two runs that proved nothing
      expect(verdict).toEqual({ state: 'unclear', reason: 'request_refused' })
    },
    60_000,
  )
})
