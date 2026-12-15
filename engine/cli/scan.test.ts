// `standards scan <url> --json` outputs the frozen v1 scan result contract the website is designed from
// (engine/contract/sample-result.md): the sample is the golden for its structure, keys and types, and the rules it states.
import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loopback } from '../sdk/testing/loopback.ts'
import { Basis, CouldntMeasureReason } from '../core/workspace/index.ts'
import type { Finding, ScanReport } from '../core/fix/index.ts'

const CLI = join(import.meta.dir, 'standards.ts')
const SAMPLE = join(import.meta.dir, '../contract/sample-result.json')

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** A value's shape: its types, an object's keys (required where every sample has it), an array's elements merged. */
interface Shape {
  types: Set<string>
  keys?: Map<string, { shape: Shape; required: boolean }>
  order?: string[]
  element?: Shape
}

const typeOf = (value: Json) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)

function shapeOf(values: Json[]): Shape {
  const shape: Shape = { types: new Set(values.map(typeOf)) }
  const objects = values.filter((value): value is { [key: string]: Json } => typeOf(value) === 'object')
  if (objects.length) {
    shape.order = Object.keys(objects[0]!)
    shape.keys = new Map()
    for (const key of new Set(objects.flatMap(Object.keys))) {
      const having = objects.filter(object => key in object)
      shape.keys.set(key, { shape: shapeOf(having.map(object => object[key]!)), required: having.length === objects.length })
    }
  }
  const arrays = values.filter((value): value is Json[] => Array.isArray(value))
  if (arrays.length && arrays.some(array => array.length)) shape.element = shapeOf(arrays.flat())
  return shape
}

/**
 * Where `value` leaves the sample's shape: a key it lacks or adds, a type it changes. A finding's `basis` is the item's
 * typed basis, whose optional fields (a source's `section`, a practice's `references`) a sample may not show: it is held
 * to the `Basis` schema instead.
 */
function mismatches(value: Json, shape: Shape, at = '$'): string[] {
  if (/\.basis$/.test(at)) return Basis.safeParse(value).success ? [] : [`${at} is not a Basis`]
  const type = typeOf(value)
  if (!shape.types.has(type)) return [`${at} is ${type}, the sample has ${[...shape.types].join(' or ')}`]
  if (type === 'object' && shape.keys) {
    const object = value as { [key: string]: Json }
    return [
      ...[...shape.keys].filter(([key, { required }]) => required && !(key in object)).map(([key]) => `${at}.${key} is missing`),
      ...Object.keys(object)
        .filter(key => !shape.keys!.has(key))
        .map(key => `${at}.${key} isn't in the sample`),
      ...Object.entries(object).flatMap(([key, child]) => (shape.keys!.has(key) ? mismatches(child, shape.keys!.get(key)!.shape, `${at}.${key}`) : [])),
    ]
  }
  if (type === 'array' && shape.element) return (value as Json[]).flatMap((child, i) => mismatches(child, shape.element!, `${at}[${i}]`))
  return []
}

// a small site that fails, meets, and has nothing for some items
const server = loopback({
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname !== '/') return new Response('not found', { status: 404 })
    const page = `<!doctype html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Požičovňa áut v Bratislave · Acme</title></head><body><main><h1>Požičovňa áut v Bratislave</h1><p>Auto od 29 € na deň.</p>
<a href="/rezervacia">Rezervovať</a></main></body></html>`
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  },
})
afterAll(() => server.stop(true))

test('standards scan --json has the sample result’s structure and keeps its rules', async () => {
  const sample = (await Bun.file(SAMPLE).json()) as Json
  // no AI budget: the AI-judged items show as couldn't measure, a state the sample doesn't have
  const env = { ...process.env, STANDARDS_PRIVATE_HOSTS: '*', STANDARDS_AI_DAILY_USD: '', STANDARDS_AI_LEDGER: '' }
  const proc = Bun.spawn(['bun', CLI, 'scan', `http://localhost:${server.port}/`, '--json'], { stdout: 'pipe', stderr: 'pipe', env })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  expect(stderr).toBe('')
  expect(code).toBe(0)
  // shown in public: no path of the machine that ran it, in a fix prompt or anywhere
  for (const local of [resolve(import.meta.dir, '../..'), homedir(), tmpdir()]) expect(stdout).not.toContain(local)
  expect(stdout).not.toMatch(/(^|[\s`"'(])\/(Users|home|private|var|tmp|root|opt|srv|mnt)\//)
  const lines = stdout.trim().split('\n')
  expect(lines).toHaveLength(1)
  const scanned = JSON.parse(lines[0]!) as ScanReport
  const frozen = sample as unknown as ScanReport

  // `reason`, additive to v1 and not in the frozen sample: on a couldn't-measure finding only, a CouldntMeasureReason;
  // the AI-judged items, with no AI budget, are paused for it. The rest is held to the sample without it.
  for (const finding of scanned.findings) {
    if (!('reason' in finding)) continue
    expect(finding.state).toBe('couldnt_measure')
    expect(CouldntMeasureReason.options).toContain(finding.reason!)
  }
  expect(scanned.findings.some(f => f.reason === 'budget')).toBe(true)
  const result: ScanReport = {
    ...scanned,
    findings: scanned.findings.map(finding => Object.fromEntries(Object.entries(finding).filter(([key]) => key !== 'reason')) as unknown as Finding),
  }

  // keys and types, as the sample has them
  const shape = shapeOf([sample])
  expect(mismatches(result as unknown as Json, shape)).toEqual([])
  expect(Object.keys(result)).toEqual(shape.order!)
  expect(Object.keys(result.findings[0]!)).toEqual(shapeOf(frozen.findings as unknown as Json[]).order!.filter(key => key in result.findings[0]!))

  // the fixed words
  expect(result.contract).toBe(frozen.contract)
  expect(result.states).toEqual(frozen.states)
  expect(result.standard).toEqual({ version: 'v1', label: `checked against just-standards v1 on ${result.checked_at.slice(0, 10)}` })

  // the jurisdiction: EU-wide only, every signal read
  expect(result.jurisdiction.applied).toEqual(['eu'])
  expect(['confident', 'unclear']).toContain(result.jurisdiction.confidence)
  expect(result.jurisdiction.detected_from.map(signal => signal.signal)).toEqual(['domain', 'language', 'currency', 'imprint'])

  // the findings: their enums, sorted by area, then not met, couldn't measure, manual, met, then must, should, nice
  const AREAS: string[] = ['lawful', 'found', 'fast', 'safe', 'usable', 'trustworthy', 'converts', 'built-well']
  const STATES: string[] = ['not_met', 'couldnt_measure', 'manual', 'met']
  const SEVERITIES: string[] = ['must', 'should', 'nice']
  const rank = (f: Finding) => [AREAS.indexOf(f.area), STATES.indexOf(f.state), SEVERITIES.indexOf(f.severity)]
  for (const finding of result.findings) {
    expect(rank(finding).every(index => index >= 0)).toBe(true)
    expect('fix_prompt' in finding).toBe(finding.state === 'not_met')
    expect(['source', 'practice']).toContain(finding.basis.kind)
  }
  const ranks = result.findings.map(rank)
  expect([...ranks].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!)).toEqual(ranks)
  expect(result.findings.some((f: Finding) => f.state === 'not_met')).toBe(true)
  expect(result.findings.some((f: Finding) => f.state === 'couldnt_measure')).toBe(true)

  // X of Y: Y is met and not met only, per area and in all, areas in their order
  const counts = (findings: Finding[]) => ({
    met: findings.filter(f => f.state === 'met').length,
    of: findings.filter(f => f.state === 'met' || f.state === 'not_met').length,
    must_not_met: findings.filter(f => f.state === 'not_met' && f.severity === 'must').length,
    manual: findings.filter(f => f.state === 'manual').length,
    couldnt_measure: findings.filter(f => f.state === 'couldnt_measure').length,
  })
  expect(result.summary).toEqual(counts(result.findings))
  for (const area of result.areas) expect(area).toMatchObject(counts(result.findings.filter((f: Finding) => f.area === area.id)))
  const order = result.areas.map(area => AREAS.indexOf(area.id))
  expect([...order].sort((a, b) => a - b)).toEqual(order)
  for (const entry of result.not_applicable) expect(AREAS).toContain(entry.area)
}, 300_000)

test('standards scan --max-seconds prints the whole v1 result soon after the limit, for a site that never answers', async () => {
  const hanging = loopback({ idleTimeout: 60, fetch: () => new Promise<Response>(() => {}) })
  const dir = await mkdtemp(join(tmpdir(), 'standards-shots-'))
  try {
    const env = { ...process.env, STANDARDS_PRIVATE_HOSTS: '*', STANDARDS_AI_DAILY_USD: '', STANDARDS_AI_LEDGER: '' }
    const started = performance.now()
    const args = ['scan', `http://localhost:${hanging.port}/`, '--json', '--max-seconds', '6', '--screenshot', dir]
    const proc = Bun.spawn(['bun', CLI, ...args], { stdout: 'pipe', stderr: 'pipe', env })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    expect(performance.now() - started).toBeLessThan(16_000)
    expect(code).toBe(0)
    // the screenshots count in the limit too
    expect(stderr).toContain('no desktop screenshot')
    const result = JSON.parse(stdout) as ScanReport
    expect(mismatches({ ...result, findings: [] } as unknown as Json, shapeOf([(await Bun.file(SAMPLE).json()) as Json]))).toEqual([])
    expect(result.summary).toMatchObject({ met: 0, of: 0, couldnt_measure: result.findings.length })
    const unfinished = result.findings.filter(finding => finding.evidence === "the scan's time ran out before this check finished")
    expect(unfinished.length).toBeGreaterThan(50)
    for (const finding of unfinished) expect(finding.reason).toBe('time')
  } finally {
    hanging.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

/** Runs a limited scan of a site nothing answers for, and checks it printed the whole result and ended soon after the limit. */
async function endsInTime(args: string[], { env, preload }: { env: Record<string, string>; preload?: string }) {
  const started = performance.now()
  const command = ['bun', ...(preload ? ['--preload', preload] : []), CLI, 'scan', ...args, '--json', '--max-seconds', '5']
  const base = { ...process.env, STANDARDS_AI_DAILY_USD: '', STANDARDS_AI_LEDGER: '' }
  const proc = Bun.spawn(command, { stdout: 'pipe', stderr: 'ignore', env: { ...base, ...env } })
  const stdout = await new Response(proc.stdout).text()
  expect(await proc.exited).toBe(0)
  // the limit, the winding down and the browser's closing; on a busy machine, some more
  expect(performance.now() - started).toBeLessThan(22_000)
  const result = JSON.parse(stdout) as ScanReport
  expect(result.findings.length).toBeGreaterThan(50)
  return result
}

test('--max-seconds holds when the browser hangs while it starts, screenshots included, and no browser is left behind', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-hang-'))
  const quick = loopback({ fetch: () => new Response('<!doctype html><title>Acme</title><h1>Cars</h1>', { headers: { 'content-type': 'text/html' } }) })
  try {
    const browser = join(dir, 'chromium')
    await Bun.write(browser, `#!/bin/sh\necho $$ >> "${dir}/pids"\nexec sleep 120\n`)
    await chmod(browser, 0o755)
    const env = { STANDARDS_PRIVATE_HOSTS: '*', STANDARDS_CHROMIUM: browser }
    const result = await endsInTime([`http://localhost:${quick.port}/`, '--screenshot', join(dir, 'shots')], { env })
    expect(result.findings.some(finding => finding.reason === 'time')).toBe(true)
    const pids = (await Bun.file(join(dir, 'pids')).text()).trim().split('\n').map(Number)
    expect(pids.length).toBeGreaterThan(0)
    for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow()
  } finally {
    quick.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)

test('--max-seconds holds when the name lookup hangs: nothing is asked, and every check says the time ran out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-dns-'))
  try {
    // a reserved name, so a stub that failed to hang would reach no site
    const preload = join(dir, 'hang.ts')
    await Bun.write(preload, "require('node:dns/promises').lookup = () => new Promise(() => {})\n")
    const result = await endsInTime(['https://hangs.test/'], { env: { STANDARDS_PRIVATE_HOSTS: '' }, preload })
    expect(result.url).toBe('https://hangs.test/')
    expect(new Set(result.findings.map(finding => finding.reason))).toEqual(new Set(['time']))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)

test('--max-seconds that is no number of seconds is refused', async () => {
  // the last is more than a timer holds: it would fire at once
  for (const seconds of ['soon', '0', '-5', '', '2147484']) {
    const proc = Bun.spawn(['bun', CLI, 'scan', 'https://hangs.test', `--max-seconds=${seconds}`], { stdout: 'pipe', stderr: 'pipe' })
    expect(await proc.exited).toBe(1)
    expect(await new Response(proc.stderr).text()).toContain('--max-seconds needs a number of seconds over 0')
  }
})
