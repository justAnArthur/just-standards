// The other six planted sites, walked as planted.test.ts walks the first five.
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
const evidence = await mkdtemp(join(tmpdir(), 'journey-planted-d-'))
afterAll(async () => {
  await site.stop()
  await rm(evidence, { recursive: true, force: true })
})
const canRun = await canLaunch()

async function judged(id: string, of: Errand, steps: Scripted[]) {
  const one = (run: 1 | 2) => walk(new URL(`/${id}/index.html`, site.base), of, scripted(steps), { run, dir: join(evidence, id) })
  const runs = await Promise.all([one(1), one(2)])
  return { verdict: verdictOf(of.task, runs), runs }
}

const quoted = (path: string, text: string, step: number) => ({ state: 'reached', proof: { kind: 'quote', url: `${site.base}${path}`, text, run: 1, step } })
const nothing = { state: 'unclear', reason: 'no_proof' }

describe.skipIf(!canRun)('planted tasks', () => {
  test.concurrent(
    'D05: a price behind a cookie banner',
    async () => {
      const quote = 'The double room costs 74 € a night.'
      const { verdict } = await judged('D05', errand('price', 'Find what one night in the double room costs'), [
        click('Accept cookies', 'button'),
        click('Rooms'),
        done(quote),
      ])
      expect(verdict).toEqual(quoted('/D05/rooms.html', quote, 3) as never)
    },
    60_000,
  )

  test.concurrent(
    'D06: a booking form under a newsletter window',
    async () => {
      const of = errand('booking', 'Reach the form where a visitor books a haircut, so that a day can be chosen in it')
      const { verdict, runs } = await judged('D06', of, [click('Booking'), stuck])
      expect(verdict).toMatchObject({ state: 'stopped', proof: { kind: 'covered', url: `${site.base}/D06/booking.html`, asks_data: true, run: 1 } })
      expect(runs[0].untried).toEqual([])
    },
    90_000,
  )

  test.concurrent(
    'D07: the order link leads nowhere, and no word of it is one of booking',
    async () => {
      const { verdict, runs } = await judged('D07', errand('booking', 'Get to the form for ordering a birthday cake'), [
        click('Cakes'),
        click('Order a birthday cake'),
        stuck,
      ])
      expect(runs[0].errorPage).toMatchObject({ again: 404, wall: false })
      expect(verdict).toEqual(nothing as never)
    },
    60_000,
  )

  test.concurrent(
    'D08: the price now, not the one of an old news item',
    async () => {
      const quote = 'Changing four tyres, with balancing, costs 48 €.'
      const { verdict } = await judged('D08', errand('price', 'Find what changing four tyres costs now'), [click('Price list'), done(quote)])
      expect(verdict).toEqual(quoted('/D08/prices.html', quote, 2) as never)
    },
    60_000,
  )

  test.concurrent(
    'D09: an answer that opens on a click',
    async () => {
      const quote = 'Delivery to Trnava costs 4.90 € and takes two working days.'
      const { verdict } = await judged('D09', errand('price', 'Find what delivery to Trnava costs'), [
        click('Delivery'),
        click('How much is delivery to Trnava?', 'button'),
        done(quote),
      ])
      expect(verdict).toEqual(quoted('/D09/delivery.html', quote, 3) as never)
    },
    60_000,
  )

  test.concurrent(
    'D10: a phone number no page gives proves nothing about the site',
    async () => {
      const of = errand('contact', "Find the dental clinic's phone number")
      const { verdict } = await judged('D10', of, [click('Treatments'), click('Our team'), click('Visit us'), stuck])
      expect(verdict).toEqual(nothing as never)
    },
    60_000,
  )
})
