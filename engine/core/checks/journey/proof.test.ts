import { describe, expect, test } from 'bun:test'
import { Journey, type JourneyStepOutcome } from '../../workspace/index.ts'
import { type RunRecord, RunRecord as Record_ } from './evidence.ts'
import { proofOf, shown, verdictOf } from './proof.ts'
import type { Cover, LastPage, PressEffects, Run } from './run.ts'

const site = 'https://acme.test'
const quiet: PressEffects = {
  address: false,
  text: false,
  tree: false,
  picture: false,
  focus: false,
  idle: false,
  request: false,
  dialog: false,
  popup: false,
  download: false,
  away: false,
  refused: false,
  loading: false,
}

type Step = RunRecord['steps'][number]
const step = (n: number, url: string, over: Partial<Step> = {}): Step => ({
  n,
  from: n === 1 ? null : n - 1,
  kind: n === 1 ? 'open' : 'click',
  via: n === 1 ? 'typed' : 'link',
  url,
  status: 200,
  title: 'Acme',
  outcome: { kind: 'worked' },
  at: '2026-12-25T10:00:00.000Z',
  ms: 5,
  shot: { path: `step-0${n}.jpg`, scroll: { y: 0, height: 800 } },
  ...over,
})

type Result = RunRecord['result']
const record = (run: 1 | 2, result: Result['outcome'], steps: Step[], quote?: string): RunRecord => ({
  task: 'price',
  run,
  model: 'scripted',
  startedAt: '2026-12-25T10:00:00.000Z',
  ms: 100,
  viewport: { w: 1366, h: 768 },
  result: { outcome: result, atStep: steps.length, ...(quote ? { quote: { text: quote, atStep: 2 } } : {}) },
  cost: { tokensIn: 1, tokensOut: 1, usd: 0.01, uncountedUsd: 0 },
  refusedRequests: [],
  steps,
})

const last = (over: Partial<LastPage> = {}): LastPage => ({ url: `${site}/pricing`, title: 'Pricing', heading: 'Pricing', text: '', fields: [], ...over })
const steps = () => [step(1, `${site}/`), step(2, `${site}/pricing`)]

const base = (run: 1 | 2, over: Partial<Run> = {}): Run => ({
  record: record(run, 'not-reachable', steps()),
  last: last(),
  moved: false,
  robots: false,
  gated: false,
  frameRefused: false,
  untried: [],
  ...over,
})

const reached = (run: 1 | 2, quote: string, page: Partial<LastPage> = {}) => base(run, { record: record(run, 'reached', steps(), quote), last: last(page) })

const errored = (run: 1 | 2, status: number, again = status, over: Partial<Run> = {}, at: Partial<Step> = {}) => {
  const outcome: JourneyStepOutcome = { kind: 'error', status }
  return base(run, {
    record: record(run, 'not-reachable', [step(1, `${site}/`), step(2, `${site}/pricing`, { outcome, status, ...at })]),
    errorPage: { step: 2, again, wall: false },
    ...over,
  })
}

const covered = (run: 1 | 2, over: Partial<Cover> = {}, page: Partial<LastPage> = {}) =>
  base(run, {
    last: last(page),
    cover: { step: 2, control: { name: 'See prices', field: false }, stillCovered: true, barred: [], ...over },
  })

const unchanged = (run: 1 | 2, first: Partial<PressEffects> = {}, again: Partial<PressEffects> = {}, name = 'Show price') =>
  base(run, { press: { step: 2, control: { name, field: false }, first: { ...quiet, ...first }, again: { ...quiet, ...again } } })

const both = (make: (run: 1 | 2) => Run) => [make(1), make(2)] as [Run, Run]
const verdict = (make: (run: 1 | 2) => Run, task: 'booking' | 'price' | 'contact' = 'price') => verdictOf(task, both(make))

test('the test records are records', () => {
  expect(Record_.safeParse(reached(1, '5 €').record).success).toBe(true)
})

describe('quote', () => {
  test('a price with its currency', () => {
    expect(proofOf('price', reached(1, 'Haircut 20 €'))).toEqual({ kind: 'quote', url: `${site}/pricing`, text: 'Haircut 20 €', run: 1, step: 2 })
    expect(verdict(run => reached(run, 'Haircut 20 €')).state).toBe('reached')
  })

  test('a price without currency is not reached', () => {
    expect(verdict(run => reached(run, 'Open since 2026'))).toEqual({ state: 'unclear', reason: 'no_proof' })
  })

  test('a contact holds a phone, an e-mail or an address, or the page has a form', () => {
    for (const quote of ['+421 900 123 456', 'Write to info@acme.test', 'Hlavná 12, 811 01 Bratislava', '12 Baker Street', 'Sídlime na ul. Mlynská 5'])
      expect(proofOf('contact', reached(1, quote))?.kind, quote).toBe('quote')
    const fields = [
      { type: 'email', name: 'e' },
      { type: 'textarea', name: 'm' },
    ]
    expect(proofOf('contact', reached(1, 'Send us a message', { fields }))?.kind).toBe('quote')
    expect(proofOf('contact', reached(1, 'We are here since 2026'))).toBeUndefined()
    expect(proofOf('contact', reached(1, 'Send us a message', { fields: [{ type: 'search', name: 'q' }] }))).toBeUndefined()
  })

  test('a booking needs a usable field and a page about booking', () => {
    const page = { title: 'Book a table', fields: [{ type: 'date', name: 'day' }] }
    expect(proofOf('booking', reached(1, 'Pick your day', page))?.kind).toBe('quote')
    expect(proofOf('booking', reached(1, 'Pick your day', { ...page, fields: [] }))).toBeUndefined()
    expect(proofOf('booking', reached(1, 'Pick your day', { ...page, fields: [{ type: 'search', name: 'q' }] }))).toBeUndefined()
    expect(proofOf('booking', reached(1, 'Pick your day', { ...page, title: 'News', heading: 'News', url: `${site}/n` }))).toBeUndefined()
  })
})

describe('status', () => {
  test('an error a link led to, the same again', () => {
    expect(verdict(run => errored(run, 404))).toEqual({ state: 'stopped', proof: { kind: 'status', url: `${site}/pricing`, status: 404, run: 1, step: 2 } })
  })

  test('a refusal status is refused, not a finding', () => {
    for (const status of [401, 403, 405, 406, 407, 429, 451, 454, 455, 466, 503])
      expect(
        verdict(run => errored(run, status)),
        `${status}`,
      ).toEqual({ state: 'unclear', reason: 'refused' })
  })

  test('a firewall or login wall, or a refusal on the second ask', () => {
    expect(verdict(run => errored(run, 500, 500, { errorPage: { step: 2, again: 500, wall: true } }))).toEqual({ state: 'unclear', reason: 'refused' })
    expect(verdict(run => errored(run, 500, 429))).toEqual({ state: 'unclear', reason: 'refused' })
  })

  test('no answer, a changed answer, a typed address and a search are not proof', () => {
    for (const run of [errored(1, 0), errored(1, 404, 200), errored(1, 404, 404, {}, { via: 'typed' }), errored(1, 404, 404, {}, { kind: 'search' })])
      expect(proofOf('price', run)).toBeUndefined()
  })

  test('a dead link that is not of the task is no finding', () => {
    const about = errored(1, 404, 404, {}, { url: `${site}/about`, target: { role: 'link', name: 'About us', box: { x: 0, y: 0, w: 1, h: 1 }, shot: 'a.jpg' } })
    expect(proofOf('price', about)).toBeUndefined()
    const named = errored(1, 404, 404, {}, { url: `${site}/p7`, target: { role: 'link', name: 'Prices', box: { x: 0, y: 0, w: 1, h: 1 }, shot: 'a.jpg' } })
    expect(proofOf('price', named)?.kind).toBe('status')
  })
})

describe('covered', () => {
  test('still covered after the program tried', () => {
    expect(verdict(run => covered(run))).toEqual({
      state: 'stopped',
      proof: { kind: 'covered', url: `${site}/pricing`, control: 'See prices', run: 1, step: 2 },
    })
  })

  test('not covered any more', () => {
    expect(proofOf('price', covered(1, { stillCovered: false }))).toBeUndefined()
  })

  test('a barred button left leaves it unclear', () => {
    expect(verdict(run => covered(run, { barred: [{ name: 'Accept', asksData: false }] }))).toEqual({ state: 'unclear', reason: 'request_refused' })
  })

  test('a cover that lets nobody on without personal data', () => {
    const result = verdict(run => covered(run, { barred: [{ name: 'Subscribe', asksData: true }] }))
    expect(result).toMatchObject({ state: 'stopped', proof: { kind: 'covered', asks_data: true } })
  })

  test('a control not of the task', () => {
    expect(proofOf('price', covered(1, { control: { name: 'Our team', field: false } }))).toBeUndefined()
    expect(proofOf('price', covered(1, { control: { name: 'Name', field: true } }))?.kind).toBe('covered')
    expect(proofOf('price', covered(1, { control: { name: 'Name', field: true } }, { title: 'Team', heading: 'Team', url: `${site}/t` }))).toBeUndefined()
  })
})

describe('unchanged', () => {
  test('nothing happened, twice', () => {
    expect(verdict(run => unchanged(run))).toEqual({
      state: 'stopped',
      proof: { kind: 'unchanged', url: `${site}/pricing`, control: 'Show price', run: 1, step: 2 },
    })
  })

  test('any effect, at either press', () => {
    for (const effect of Object.keys(quiet) as (keyof PressEffects)[]) {
      expect(proofOf('price', unchanged(1, { [effect]: true })), effect).toBeUndefined()
      expect(proofOf('price', unchanged(1, {}, { [effect]: true })), effect).toBeUndefined()
    }
  })

  test('a form field only takes the focus', () => {
    const field = base(1, { press: { step: 2, control: { name: 'Price', field: true }, first: quiet, again: quiet } })
    expect(proofOf('price', field)).toBeUndefined()
  })

  test('beside a frame we refused something, neither a dead button nor a cover is the site’s, but an error page is', () => {
    const refused = { state: 'unclear', reason: 'request_refused' } as never
    expect(verdict(run => ({ ...unchanged(run), frameRefused: true }))).toEqual(refused)
    expect(verdict(run => ({ ...covered(run), frameRefused: true }))).toEqual(refused)
    expect(verdict(run => errored(run, 404, 404, { frameRefused: true }))).toMatchObject({ state: 'stopped', proof: { kind: 'status' } })
  })

  test('a control not of the task', () => {
    expect(proofOf('price', unchanged(1, {}, {}, 'Menu'))).toBeUndefined()
  })
})

describe('two runs', () => {
  test('different controls, pages, statuses or kinds are unclear', () => {
    const pairs: [Run, Run][] = [
      [unchanged(1), unchanged(2, {}, {}, 'Price list')],
      [errored(1, 404), errored(2, 500)],
      [errored(1, 404), covered(2)],
      [errored(1, 404), errored(2, 404, 404, {}, { url: `${site}/other` })],
      [errored(1, 404), base(2)],
      [reached(1, '5 €'), errored(2, 404)],
    ]
    for (const runs of pairs) expect(verdictOf('price', runs)).toEqual({ state: 'unclear', reason: 'runs_differ' })
  })

  test('the same page by another spelling is the same', () => {
    expect(verdictOf('price', [errored(1, 404), errored(2, 404, 404, {}, { url: 'https://www.acme.test/pricing/?a=1' })]).state).toBe('stopped')
  })

  test('both give up with nothing proved', () => {
    expect(verdict(run => base(run))).toEqual({ state: 'unclear', reason: 'no_proof' })
  })

  test('the most telling reason, and no finding under it', () => {
    const cases: [Partial<Run>, string][] = [
      [{ robots: true }, 'robots'],
      [{ gated: true }, 'request_refused'],
      [{ ended: 'refused' }, 'refused'],
      [{ ended: 'budget' }, 'budget'],
      [{ ended: 'time' }, 'time'],
      [{ ended: 'error' }, 'error'],
    ]
    for (const [over, reason] of cases) {
      const run2 = over.ended ? { ...errored(2, 404, 404, over), record: record(2, 'not-measured', steps()), errorPage: undefined } : errored(2, 404, 404, over)
      expect(verdictOf('price', [errored(1, 404), run2]), reason).toEqual({ state: 'unclear', reason } as never)
    }
  })

  test('a page that moves by itself still shows a quote, a status and a cover, never an unchanged press', () => {
    for (const run of [reached(1, '5 €'), errored(1, 404), covered(1)]) expect(proofOf('price', { ...run, moved: true })).toBeDefined()
    expect(proofOf('price', { ...unchanged(1), moved: true })).toBeUndefined()
  })

  test('a way of the task left untried stops nothing, though a quote still shows it reached', () => {
    const untried = ['Book online']
    for (const run of [errored(1, 404), covered(1), unchanged(1)]) expect(proofOf('price', { ...run, untried })).toBeUndefined()
    expect(proofOf('price', { ...reached(1, '5 €'), untried })).toBeDefined()
    expect(verdict(run => ({ ...covered(run), untried }))).toEqual({ state: 'unclear', reason: 'no_proof' })
  })

  test('a run whose quote was refused has no proof, which is no error', () => {
    const refused = (run: 1 | 2) =>
      base(run, { record: { ...record(run, 'our-fault', steps()), result: { outcome: 'our-fault', atStep: 2, quoteRefused: 'not_on_page' } } })
    expect(verdict(refused)).toEqual({ state: 'unclear', reason: 'no_proof' })
    expect(verdictOf('price', [refused(1), base(2)])).toEqual({ state: 'unclear', reason: 'no_proof' })
    expect(verdictOf('price', [refused(1), reached(2, '5 €')])).toEqual({ state: 'unclear', reason: 'runs_differ' })
  })

  test('page_moves only where it mattered', () => {
    const moving = (run: 1 | 2) => ({ ...unchanged(run), moved: true })
    expect(verdict(moving)).toEqual({ state: 'unclear', reason: 'page_moves' })
    expect(verdict(run => base(run, { moved: true, ended: 'moves' }))).toEqual({ state: 'unclear', reason: 'page_moves' })
    expect(verdict(run => base(run, { moved: true }))).toEqual({ state: 'unclear', reason: 'no_proof' })
    expect(verdict(run => ({ ...errored(run, 404), moved: true })).state).toBe('stopped')
  })
})

describe('shown', () => {
  const secret = step(2, `${site}/find?q=hunter2&token=abc#frag`, {
    query: 'typed words',
    title: `A\u0000title\n${'x'.repeat(300)}`,
    modelMs: 3,
    target: { role: 'link', name: 'Go  on', box: { x: 0, y: 0, w: 1, h: 1 }, shot: 'step-02.jpg' },
  })
  const run = record(1, 'not-reachable', [secret])
  const v1 = shown({
    ...run,
    answer: 'the answer',
    result: { ...run.result, quoteRefused: 'short' },
    refusedRequests: [{ method: 'POST', url: `${site}/x`, atStep: 1 }],
  })

  test('a parameter without `=` is a value', () => {
    expect(shown(record(1, 'not-reachable', [step(1, `${site}/?abc123&q=1&&x=`)])).steps[0]!.url).toBe(`${site}/?q&x`)
  })

  test('query values are gone, names stay', () => {
    expect(v1.steps[0]!.url).toBe(`${site}/find?q&token`)
    expect(JSON.stringify(v1)).not.toMatch(/hunter2|abc|frag|typed words|the answer|refusedRequests|\/x"/)
  })

  test('words are cleaned and the run fits the schema', () => {
    expect(v1.quote_refused).toBe('short')
    expect(v1.outcome).toBe('not_reachable')
    expect(v1.steps[0]!.title).toStartWith('A title x')
    expect(v1.steps[0]!.title).toHaveLength(200)
    expect(v1.steps[0]!.target!.name).toBe('Go on')
    expect(Journey.safeParse({ state: 'unclear', task: 'price', reason: 'no_proof', runs: [v1] }).success).toBe(true)
  })

  test('the proof is cleaned too', () => {
    expect(proofOf('price', errored(1, 404, 404, {}, { url: `${site}/pricing?session=s3cret` }))).toMatchObject({ url: `${site}/pricing?session` })
  })
})

describe('the schema', () => {
  const proof = { kind: 'status', url: site, status: 404, run: 1, step: 2 }
  const ok = (value: unknown) => Journey.safeParse(value).success

  test('states and what each needs', () => {
    expect(ok({ state: 'stopped', task: 'price', proof, runs: [] })).toBe(true)
    expect(ok({ state: 'not_walked', reason: 'no_task', runs: [] })).toBe(true)
    expect(ok({ state: 'stopped', task: 'price', runs: [] })).toBe(false)
    expect(ok({ state: 'stopped', proof, runs: [] })).toBe(false)
    expect(ok({ state: 'reached', task: 'price', proof, runs: [] })).toBe(false)
    expect(ok({ state: 'unclear', reason: 'no_proof', runs: [] })).toBe(false)
    expect(ok({ state: 'unclear', task: 'price', reason: 'no_task', runs: [] })).toBe(false)
    expect(ok({ state: 'not_walked', reason: 'no_task', proof, runs: [] })).toBe(false)
  })

  test('strict', () => {
    expect(ok({ state: 'not_walked', reason: 'error', runs: [], error: 'boom' })).toBe(false)
    expect(ok({ state: 'stopped', task: 'price', proof: { ...proof, why: 'x' }, runs: [] })).toBe(false)
    expect(ok({ state: 'unclear', task: 'price', reason: 'no_proof', runs: [{ outcome: 'reached', ms: 1, steps: [], answer: 'x' }] })).toBe(false)
  })
})
