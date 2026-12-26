// Results of several scans joined into one valid v1 result: each item's newest, with its own date.
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { Area, Basis, CouldntMeasureReason, Crawl, HomeAnswer, Journey, LinkProblem, Severity } from 'just-standards/schema'
import sample from '../../contract/sample-result.json'
import { assemble, Coverage, coveredBy, type Finding, type FindingState, JoinError, joinResults as joinAt, type ScanReport } from './index.ts'

/** Every scan of these tests is past. */
const joinResults = (results: ScanReport[]) => joinAt(results, new Date('2027-01-01'))

type State = FindingState | { na: string }
interface Scan {
  at: string
  /** what it checked: its state, and the version it was checked at (1 when only a state is given) */
  checked: Record<string, State | [State, number]>
  /** the rest of the standard, by version; undefined for a full scan, which says nothing of versions */
  rest?: Record<string, number>
  owners?: string[]
  url?: string
}

const base = { area: 'found' as const, basis: { kind: 'practice' as const, why: 'for the test' } }
const iso = (at: string) => (at.includes('T') ? at : `${at}T08:00:00.000Z`)
const jurisdiction: ScanReport['jurisdiction'] = {
  applied: ['eu'],
  confidence: 'unclear',
  detected_from: [{ signal: 'domain', value: 'acme.test', reading: 'a generic domain' }],
  note: '',
}

/** A scan's result, as `scanReport` makes one. */
function scanned({ at, checked, rest, owners = [], url = 'https://acme.test/' }: Scan): ScanReport {
  const checked_at = iso(at)
  const entries = Object.entries(checked).map(([item, given]) => {
    const [state, version] = Array.isArray(given) ? given : [given, 1]
    return { item, state, version }
  })
  const owner = (item: string) => (owners.includes(item) ? { needs_owner: true as const } : {})
  return assemble({
    url,
    checked_at,
    jurisdiction,
    findings: entries.flatMap(({ item, state }): Finding[] =>
      typeof state === 'string' ? [{ ...base, item, title: item, severity: 'must', state, evidence: `${item} on ${at}`, checked_at }] : [],
    ),
    not_applicable: entries.flatMap(({ item, state }) => (typeof state === 'string' ? [] : [{ item, title: item, area: base.area, reason: state.na }])),
    ...(rest
      ? {
          coverage: {
            items: Object.fromEntries(entries.map(({ item, version }) => [item, { checked_at, version, ...owner(item) }])),
            not_checked: Object.entries(rest).map(([item, version]) => ({
              item,
              title: item,
              area: base.area,
              severity: 'must' as const,
              version,
              ...owner(item),
            })),
          },
        }
      : {}),
  })
}

const statesOf = (report: ScanReport) =>
  Object.fromEntries(report.findings.map(finding => [finding.item, `${finding.state} ${finding.checked_at.slice(0, 10)}`]))
const unchecked = (report: ScanReport) => Object.fromEntries(report.coverage!.not_checked.map(entry => [entry.item, entry.changed ? 'changed' : 'never']))

const full = scanned({ at: '2026-12-01', checked: { a: 'met', b: 'not_met', c: 'manual', d: { na: 'one language' } } })
const daily = scanned({ at: '2026-12-16', checked: { a: 'not_met' }, rest: { b: 1, c: 1, d: 1 } })

describe('joinResults', () => {
  test("keeps each item's newest result with its own date, whatever the order given", () => {
    for (const order of [
      [full, daily],
      [daily, full],
    ]) {
      const joined = joinResults(order)
      expect(statesOf(joined)).toEqual({ a: 'not_met 2026-12-16', b: 'not_met 2026-12-01', c: 'manual 2026-12-01' })
      expect(joined.not_applicable.map(entry => entry.item)).toEqual(['d'])
      expect(joined.summary).toEqual({ met: 0, of: 2, must_not_met: 2, manual: 1, couldnt_measure: 0 })
      expect(joined.areas).toEqual([{ id: 'found', name: 'Found', ...joined.summary }])
      expect(joined.coverage!.items.d).toEqual({ checked_at: iso('2026-12-01') })
      expect(unchecked(joined)).toEqual({})
    }
  })

  test('claims no more than its oldest result: checked_at is that date, and the label names both days', () => {
    const joined = joinResults([full, daily])
    expect(joined.checked_at).toBe(iso('2026-12-01'))
    expect(joined.standard.label).toBe('checked against just-standards v1 between 2026-12-01 and 2026-12-16')
    expect(joinResults([full]).standard.label).toBe('checked against just-standards v1 on 2026-12-01')
    // a partial scan's own label says so, and so does a joined one with a gap
    expect(daily.standard.label).toBe('partly checked against just-standards v1 on 2026-12-16')
    expect(joinResults([daily]).standard.label).toBe('partly checked against just-standards v1 on 2026-12-16')
  })

  test('is the v1 shape with one key more, which a strict reader can add', () => {
    const joined = joinResults([full, daily])
    const { coverage, ...rest } = joined
    expect(Object.keys(rest)).toEqual(Object.keys(full))
    expect(Coverage.parse(coverage)).toEqual(coverage!)
    expect(full).not.toHaveProperty('coverage')
    // the findings are the scans' own, untouched
    expect(joined.findings.find(finding => finding.item === 'b')).toEqual(full.findings.find(finding => finding.item === 'b')!)
  })

  test("has no site timing: each scan timed only what it ran, so none of theirs is the joined result's", () => {
    const timing = (answered: number) => ({
      requests: { answered, median_ms: 300 * answered, timed_out: 0, dropped: 0 },
      page_loads: { loaded: 1, median_ms: 900, timed_out: 0, dropped: 0 },
    })
    const timed = (scan: ScanReport, answered: number) => ({ ...scan, site_timing: timing(answered) })
    for (const results of [[timed(full, 40), timed(daily, 2)], [timed(daily, 2)], [full, timed(daily, 2)]])
      expect(joinResults(results)).not.toHaveProperty('site_timing')
  })

  test('drops what left the standard, and says what is new in it, or has another check now, as not checked', () => {
    const before = scanned({ at: '2026-12-02', checked: { a: 'met', b: 'met', gone: 'not_met' }, rest: {} })
    const after = scanned({ at: '2026-12-16', checked: { a: 'met' }, rest: { b: 2, new: 1 } })
    const joined = joinResults([before, after])
    expect(statesOf(joined)).toEqual({ a: 'met 2026-12-16' })
    expect(unchecked(joined)).toEqual({ b: 'changed', new: 'never' })
    expect(joined.summary).toMatchObject({ met: 1, of: 1, must_not_met: 0 })
    expect(Object.keys(joined.coverage!.items)).toEqual(['a'])
    // checked again, they count again
    const later = joinResults([joined, scanned({ at: '2026-12-17', checked: { b: ['met', 2], new: 'not_met' }, rest: { a: 1 } })])
    expect(statesOf(later)).toEqual({ a: 'met 2026-12-16', b: 'met 2026-12-17', new: 'not_met 2026-12-17' })
    expect(unchecked(later)).toEqual({})
  })

  test('joining each new scan into the joined result is the same as joining them all', () => {
    const scans = [
      full,
      daily,
      scanned({ at: '2026-12-17', checked: { b: ['met', 2], d: { na: 'one language' } }, rest: { a: 1, c: 2, e: 1 } }),
      scanned({ at: '2026-12-18', checked: { a: 'met' }, rest: { b: 2, c: 2, d: 1, e: 1 } }),
      scanned({ at: '2026-12-19', checked: { a: 'couldnt_measure' }, rest: { b: 3, c: 2, d: 1, e: 1 } }),
      scanned({ at: '2026-12-20', checked: { a: 'met' }, rest: { b: 3, c: 2, d: 1, e: 1 } }),
    ]
    const one = scans.reduce((kept, scan) => joinResults([kept, scan]))
    expect(one).toEqual(joinResults(scans))
    // c's only result is the full scan's, which said no version: kept, as nothing says its check changed
    expect(statesOf(one)).toEqual({ a: 'met 2026-12-20', c: 'manual 2026-12-01' })
    expect(unchecked(one)).toEqual({ b: 'changed', e: 'never' })
  })

  test('items that need the owner are no gap while nobody checked them', () => {
    const probe = scanned({ at: '2026-12-10', checked: { probe: 'not_met' }, rest: { a: 1, b: 1, psi: 1 }, owners: ['probe', 'psi'] })
    const later = scanned({ at: '2026-12-16', checked: { a: 'met', b: 'met' }, rest: { probe: 1, psi: 1 }, owners: ['probe', 'psi'] })
    const joined = joinResults([probe, later])
    expect(statesOf(joined)).toEqual({ a: 'met 2026-12-16', b: 'met 2026-12-16', probe: 'not_met 2026-12-10' })
    expect(unchecked(joined)).toEqual({ psi: 'never' })
    expect(joined.standard.label).toBe('checked against just-standards v1 between 2026-12-10 and 2026-12-16')
  })

  test("a full scan that doesn't say its versions can only be the start: newer than results that do, it is refused", () => {
    const later = scanned({ at: '2026-12-17', checked: { a: 'met', gone: 'not_met' } })
    expect(() => joinResults([daily, later])).toThrow('scan with --coverage')
    expect(() => joinResults([joinResults([full, daily]), later])).toThrow(JoinError)
    // several of them alone are in the order of their dates, as ever
    expect(statesOf(joinResults([later, full]))).toEqual({ a: 'met 2026-12-17', gone: 'not_met 2026-12-17' })
    // nor is what it found kept where a newer result of that item no longer counts
    const changed = scanned({ at: '2026-12-18', checked: { b: 'met' }, rest: { a: 2, c: 1, d: 1 } })
    expect(unchecked(joinResults([full, daily, changed]))).toEqual({ a: 'changed' })
    expect(joinResults([joinResults([full, daily]), changed])).toEqual(joinResults([full, daily, changed]))
  })

  test('an item a met one covered is unchecked once that one no longer counts', () => {
    const before = scanned({ at: '2026-12-02', checked: { strict: 'met', loose: { na: coveredBy('strict') } }, rest: { a: 1 } })
    const after = scanned({ at: '2026-12-16', checked: { a: 'met' }, rest: { strict: 2, loose: 1 } })
    expect(unchecked(joinResults([before, after]))).toEqual({ strict: 'changed', loose: 'changed' })
  })

  test('a stricter item and what it covers stay one answer, whichever of two scans at once had the newest of each', () => {
    const early = scanned({ at: '2026-12-16T08:00:00.000Z', checked: { strict: 'met', loose: { na: coveredBy('strict') } }, rest: {} })
    const late = scanned({ at: '2026-12-16T08:01:00.000Z', checked: { strict: 'not_met', loose: 'met' }, rest: {} })
    // the early scan's last item ended after the late one's
    early.coverage!.items.loose!.checked_at = '2026-12-16T08:02:00.000Z'
    const joined = joinResults([early, late])
    expect(joined.findings.map(({ item, state }) => `${item} ${state}`).sort()).toEqual(['loose met', 'strict not_met'])
    // and the other way round: the strict item's newest is the met one
    const [met, failed] = [structuredClone(early), structuredClone(late)]
    met.findings[0]!.checked_at = met.coverage!.items.strict!.checked_at = '2026-12-16T08:03:00.000Z'
    met.coverage!.items.loose!.checked_at = '2026-12-16T08:00:00.000Z'
    expect(joinResults([met, failed])).toMatchObject({ summary: { met: 1, of: 1 }, not_applicable: [{ item: 'loose' }] })
  })

  test("an older engine that ends last doesn't take a newer check's result away", () => {
    const newer = scanned({ at: '2026-12-16', checked: { a: ['not_met', 2] }, rest: { b: 1 } })
    const older = scanned({ at: '2026-12-17', checked: { b: 'met' }, rest: { a: 1 } })
    expect(statesOf(joinResults([newer, older]))).toEqual({ a: 'not_met 2026-12-16', b: 'met 2026-12-17' })
  })

  test('scans that overlap an upgrade: an older version never replaces a newer one, and the older engine decides no standard', () => {
    const upgraded = scanned({ at: '2026-12-16T08:00:00.000Z', checked: { a: ['not_met', 2], new: 'met' }, rest: { b: 1 } })
    // started before the upgrade, ended after it
    const late = scanned({ at: '2026-12-16T09:00:00.000Z', checked: { a: ['met', 1], b: 'met', gone: 'not_met' }, rest: {} })
    const joined = joinResults([upgraded, late])
    expect(joined.findings.map(({ item, state }) => `${item} ${state}`).sort()).toEqual(['a not_met', 'b met', 'new met'])
    expect(joined.coverage!.items.a!.version).toBe(2)
    // known only from what the upgraded engine didn't check: the old result doesn't count
    const notYet = scanned({ at: '2026-12-16T08:00:00.000Z', checked: { new: 'met' }, rest: { a: 2, b: 1 } })
    for (const order of [
      [notYet, late],
      [late, notYet],
    ]) {
      expect(Object.keys(statesOf(joinResults(order))).sort()).toEqual(['b', 'new'])
      expect(unchecked(joinResults(order))).toEqual({ a: 'changed' })
    }
  })

  test("refuses what it can't read: another contract or standard, a date that is none, or one to come", () => {
    const with_ = (change: (report: ScanReport) => void) => {
      const report = structuredClone(daily)
      change(report)
      return () => joinAt([full, report], new Date('2026-12-16T09:00:00.000Z'))
    }
    expect(with_(() => {})).not.toThrow()
    expect(with_(report => (report.contract = 'another'))).toThrow(JoinError)
    expect(with_(report => (report.standard.version = 'v2'))).toThrow('only results of the standard v1')
    for (const bad of ['', 'yesterday', '2026', '2026-13-45T08:00:00.000Z']) {
      expect(with_(report => (report.checked_at = bad))).toThrow("can't be read")
      expect(with_(report => (report.findings[0]!.checked_at = bad))).toThrow(JoinError)
      expect(with_(report => (report.coverage!.items.a!.checked_at = bad))).toThrow(JoinError)
    }
    // the date of a finding is in two places, and says the same in both
    const dated = (at: string) => (report: ScanReport) => void (report.findings[0]!.checked_at = report.coverage!.items.a!.checked_at = at)
    // two machines' clocks may differ a little
    expect(with_(dated('2026-12-16T09:04:00.000Z'))).not.toThrow()
    expect(with_(dated('2026-12-16T09:06:00.000Z'))).toThrow('still to come')
  })

  test('input of any other shape is a JoinError too, never another error or a wrong count', () => {
    const without = (...keys: string[]) => keys.map(key => Object.fromEntries(Object.entries(daily).filter(([name]) => name !== key)) as unknown as ScanReport)
    const changed = (change: Record<string, unknown>) => ({ ...daily, ...change }) as unknown as ScanReport
    const [finding] = daily.findings
    const inapplicable = scanned({ at: '2026-12-15', checked: { a: { na: 'no shop' } }, rest: { b: 1 } })
    const bad = [
      null as unknown as ScanReport,
      ...without('url', 'findings', 'not_applicable', 'jurisdiction', 'checked_at', 'standard', 'contract'),
      changed({ findings: [null] }),
      changed({ findings: [finding, finding] }),
      changed({ findings: [{ ...finding, state: 'passed' }] }),
      changed({ findings: [{ ...finding, severity: 'huge' }] }),
      changed({ coverage: null }),
      changed({ coverage: {} }),
      changed({ coverage: { items: { a: null }, not_checked: [] } }),
      changed({ coverage: { items: { a: { ...daily.coverage!.items.a, version: '1' } }, not_checked: [] } }),
      changed({ coverage: { items: {}, not_checked: [] } }),
      // as many items as it has results of, one of them another
      { ...inapplicable, coverage: { items: { other: inapplicable.coverage!.items.a! }, not_checked: [] } },
      changed({ checked_at: '2026-02-30T08:00:00.000Z' }),
      changed({ checked_at: '2026-12-16T08:00:00' }),
    ]
    for (const one of bad) expect(() => joinResults([one])).toThrow(JoinError)
    expect(() => joinAt(null as unknown as ScanReport[])).toThrow(JoinError)
    expect(() => joinAt([daily], new Date('never'))).toThrow(JoinError)
  })

  test('refuses nothing to join, and results of different sites', () => {
    expect(() => joinResults([])).toThrow(JoinError)
    expect(() => joinResults([full, scanned({ at: '2026-12-16', checked: {}, url: 'https://other.test/' })])).toThrow('different sites')
  })
})

test('a host without Bun can import it', async () => {
  const built = await Bun.build({ entrypoints: [`${import.meta.dir}/index.ts`], target: 'node' })
  expect(built.success).toBe(true)
  const code = await built.outputs[0]!.text()
  expect(code).not.toMatch(/\bBun\.|node:fs|node:child_process/)
})

describe('a finding with `answer`, additive to v1', () => {
  /** A finding as a host that refuses unknown keys wrote v1 down before `answer`. */
  const frozen = z.strictObject({
    item: z.string(),
    title: z.string(),
    area: Area,
    severity: Severity,
    state: z.enum(['met', 'not_met', 'manual', 'couldnt_measure']),
    evidence: z.string(),
    reason: CouldntMeasureReason.optional(),
    basis: Basis,
    checked_at: z.string(),
    fix_prompt: z.string().optional(),
  })
  const answer = { status: 400, refusal: false }
  const carrying = { ...sample.findings[0]!, answer }

  test('is taken by a reader that ignores keys it does not know', () => {
    expect(z.looseObject(frozen.shape).safeParse(carrying).success).toBe(true)
  })

  test('is refused by the frozen strict shape until that adds the key', () => {
    expect(frozen.safeParse(sample.findings[0]).success).toBe(true)
    expect(frozen.safeParse(carrying).error?.issues).toMatchObject([{ code: 'unrecognized_keys', keys: ['answer'] }])
    expect(frozen.extend({ answer: HomeAnswer.optional() }).safeParse(carrying).success).toBe(true)
  })

  test('stays on the finding through a join', () => {
    const scan = scanned({ at: '2026-12-16', checked: { a: 'not_met' }, rest: {} })
    const joined = joinResults([{ ...scan, findings: scan.findings.map(finding => ({ ...finding, answer })) }])
    expect(joined.findings.map(finding => finding.answer)).toEqual([answer])
  })
})

describe('where a finding is, additive to v1', () => {
  const keys = {
    pages: ['https://acme.test/a'],
    pages_total: 21,
    links: [{ href: 'https://acme.test/x', status: 404, pages: [], pages_total: 1 }],
    links_total: 1,
  }
  const finding = { ...sample.findings[0]!, ...keys }
  const scan = scanned({ at: '2026-12-16', checked: { a: 'not_met' }, rest: {} })
  const crawl: Crawl = { limit: 20, pages: [{ url: 'https://acme.test/', status: 200, via: 'home' }] }

  test('is refused by a strict finding until that adds the keys as the changelog says', () => {
    const strict = z.strictObject(Object.fromEntries(Object.keys(sample.findings[0]!).map(key => [key, z.unknown()])))
    expect(strict.safeParse(finding).error?.issues).toMatchObject([{ code: 'unrecognized_keys', keys: Object.keys(keys) }])
    const upgraded = strict.extend({
      pages: z.array(z.string()).optional(),
      pages_total: z.number().optional(),
      links: z.array(LinkProblem).optional(),
      links_total: z.number().optional(),
    })
    expect(upgraded.safeParse(finding).success).toBe(true)
    expect(upgraded.safeParse(sample.findings[0]).success).toBe(true)
  })

  test('stays on a finding through a join; the crawl is of one scan, and leaves with it', () => {
    const joined = joinResults([{ ...scan, crawl, findings: scan.findings.map(one => ({ ...one, ...keys })) }])
    expect(joined.findings[0]).toMatchObject(keys)
    expect(joined).not.toHaveProperty('crawl')
  })
})

describe('the journey, additive to v1', () => {
  const journey: Journey = { state: 'not_walked', reason: 'no_task', runs: [] }
  const scan = scanned({ at: '2026-12-16', checked: { a: 'not_met' }, rest: {} })

  test('is assembled into the result of its scan, changing no other key, and leaves it with a join', () => {
    const { url, checked_at, jurisdiction, findings, not_applicable } = scan
    const parts = { url, checked_at, jurisdiction, findings, not_applicable }
    const without = assemble(parts)
    expect(assemble({ ...parts, journey })).toEqual({ ...without, journey })
    expect(without).not.toHaveProperty('journey')
    expect(joinResults([{ ...scan, journey }])).not.toHaveProperty('journey')
  })
})
