import { afterAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo, setEnv } from 'just-standards/sdk/testing/repo'
import dependencyVulns, { byPackage, cvss3, cvss4, fixedIn, severityOf, type Vuln } from './check.ts'

describe('severity', () => {
  test('CVSS v3 base scores', () => {
    expect(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8)
    expect(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H')).toBe(10)
    expect(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N')).toBe(5.3)
    expect(cvss3('CVSS:3.0/AV:N/AC:H/PR:N/UI:R/S:U/C:H/I:N/A:N')).toBe(5.3)
    expect(cvss3('CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H')).toBe(8.8)
    expect(cvss3('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N')).toBeUndefined()
  })
  test('junk: a record scored only by a CVSS v4 vector is not unknown: its band matches v4', () => {
    const v4 = (rest: string) => `CVSS:4.0/${rest}`
    expect(severityOf({ id: 'CVE-4', severity: [{ type: 'CVSS_V4', score: v4('AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N') }] })).toBe('critical')
    // v4 8.5
    expect(severityOf({ id: 'CVE-5', severity: [{ type: 'CVSS_V4', score: v4('AV:L/AC:L/AT:N/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N') }] })).toBe('high')
    // v4 6.9 and a stored XSS's 5.1
    expect(severityOf({ id: 'CVE-6', severity: [{ type: 'CVSS_V4', score: v4('AV:N/AC:L/AT:N/PR:N/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N') }] })).toBe('medium')
    expect(severityOf({ id: 'CVE-7', severity: [{ type: 'CVSS_V4', score: v4('AV:N/AC:L/AT:N/PR:N/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N') }] })).toBe('medium')
    expect(cvss4('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N')).toBe(0)
    expect(cvss4('CVSS:4.0/AV:N/AC:L')).toBeUndefined()
    expect(cvss4('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeUndefined()
  })

  test("GitHub's label first, then CVSS; a malicious package is critical", () => {
    expect(
      severityOf({
        id: 'GHSA-1',
        database_specific: { severity: 'MODERATE' },
        severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }],
      }),
    ).toBe('medium')
    expect(severityOf({ id: 'CVE-1', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] })).toBe('critical')
    expect(severityOf({ id: 'MAL-2025-1' })).toBe('critical')
    expect(severityOf({ id: 'OSV-1' })).toBe('unknown')
  })
  test('the lowest fixed version above the locked one', () => {
    const vuln: Vuln = {
      id: 'GHSA-x',
      affected: [
        { package: { ecosystem: 'npm', name: 'next' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '14.2.25' }] }] },
        { package: { ecosystem: 'npm', name: 'next' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '15.0.0' }, { fixed: '15.2.3' }] }] },
      ],
    }
    expect(fixedIn(vuln, 'next', '15.1.0')).toBe('15.2.3')
    expect(fixedIn(vuln, 'other', '15.1.0')).toBeUndefined()
  })
})

// A fake OSV: next@15.1.0 has a high advisory (and its CVE alias), lodash a moderate one, left-pad a withdrawn critical.
const VULNS: Record<string, Vuln> = {
  'GHSA-next-high': {
    id: 'GHSA-next-high',
    aliases: ['CVE-2025-1'],
    database_specific: { severity: 'HIGH' },
    affected: [{ package: { ecosystem: 'npm', name: 'next' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '15.0.0' }, { fixed: '15.2.3' }] }] }],
  },
  'CVE-2025-1': { id: 'CVE-2025-1', aliases: ['GHSA-next-high'], severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] },
  'GHSA-lodash-mod': { id: 'GHSA-lodash-mod', database_specific: { severity: 'MODERATE' } },
  'GHSA-pad-gone': { id: 'GHSA-pad-gone', withdrawn: '2025-01-01T00:00:00Z', database_specific: { severity: 'CRITICAL' } },
}
const AFFECTED: Record<string, string[]> = {
  'next@15.1.0': ['CVE-2025-1', 'GHSA-next-high'],
  'lodash@4.17.20': ['GHSA-lodash-mod'],
  'left-pad@1.3.0': ['GHSA-pad-gone'],
}
const batches: number[] = []
const osv = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/v1/querybatch') {
      const { queries } = (await request.json()) as { queries: { package: { name: string; ecosystem: string }; version: string }[] }
      batches.push(queries.length)
      if (queries.length > 1000) return Response.json({ code: 3, message: 'too many queries' }, { status: 400 })
      return Response.json({
        results: queries.map(q =>
          AFFECTED[`${q.package.name}@${q.version}`]
            ? { vulns: AFFECTED[`${q.package.name}@${q.version}`]!.map(id => ({ id, modified: '2025-01-01T00:00:00Z' })) }
            : {},
        ),
      })
    }
    const id = decodeURIComponent(pathname.replace('/v1/vulns/', ''))
    return VULNS[id] ? Response.json(VULNS[id]) : Response.json({ code: 5, message: 'Bug not found.' }, { status: 404 })
  },
})
const restore = setEnv({ STANDARDS_OSV_URL: osv.url.origin })
const dirs: string[] = []
afterAll(async () => {
  osv.stop(true)
  restore()
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return dependencyVulns(contextOf({ path: dir }))
}
const lockOf = (packages: Record<string, string>) =>
  JSON.stringify({
    lockfileVersion: 3,
    packages: { '': { name: 'app' }, ...Object.fromEntries(Object.entries(packages).map(([name, version]) => [`node_modules/${name}`, { version }])) },
  })
const DEPS = JSON.stringify({ dependencies: { react: '^19.0.0' } })

test('a high advisory fails, with its fixed version; the alias is not counted twice; moderate in production is a should', async () => {
  const outcome = await check({
    'package.json': '{}',
    'package-lock.json': lockOf({ next: '15.1.0', lodash: '4.17.20', 'left-pad': '1.3.0', react: '19.0.0' }),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      '1 critical or high advisories on 1 of 4 package versions in package-lock.json: next@15.1.0 → GHSA-next-high high, fixed in 15.2.3; should fix 1 moderate in production dependencies: lodash@4.17.20 → GHSA-lodash-mod medium, no fixed version yet',
  })
})

test('junk: a vulnerable app lockfile beside a clean root lockfile still fails: every lockfile is read', async () => {
  const outcome = await check({
    'package.json': DEPS,
    'package-lock.json': lockOf({ react: '19.0.0' }),
    'apps/web/package.json': JSON.stringify({ dependencies: { next: '15.1.0' } }),
    'apps/web/package-lock.json': lockOf({ next: '15.1.0' }),
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('in apps/web/package-lock.json, package-lock.json: next@15.1.0 → GHSA-next-high high')
})

test('an app in a monorepo is audited from its workspace’s lockfile, above its folder', async () => {
  const dir = await gitRepo({
    'frontend/package.json': JSON.stringify({ name: 'mono', private: true }),
    'frontend/package-lock.json': lockOf({ next: '15.1.0' }),
    'frontend/apps/www/package.json': JSON.stringify({ dependencies: { next: '^15.0.0' } }),
  })
  dirs.push(dir)
  const outcome = await dependencyVulns(contextOf({ path: `${dir}/frontend/apps/www` }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('in ../../package-lock.json: next@15.1.0 → GHSA-next-high high')
})

test('junk: no lockfile is not a pass: n/a without dependencies, a fail with them', async () => {
  expect(await check({ 'package.json': '{}' })).toEqual({ state: 'na', evidence: expect.stringContaining('declare no dependencies') })
  expect((await check({ 'README.md': '# hi' })).state).toBe('na')
  expect((await check({ 'package.json': DEPS })).evidence).toEndWith(
    "declare dependencies but no lockfile is committed, so the installed versions can't be known (or audited)",
  )
})

test('a moderate advisory only in development dependencies is counted, not a should', async () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, 'node_modules/lodash': { version: '4.17.20', dev: true } } })
  expect(await check({ 'package.json': DEPS, 'package-lock.json': lock })).toEqual({
    state: 'pass',
    evidence: 'no critical or high advisories in 1 package versions in package-lock.json (OSV); also 1 medium (dev)',
  })
})

test('several advisories on one package are one line, with the version that fixes them all', () => {
  const pkg = { name: 'next', version: '16.2.6' }
  const f = (id: string, severity: 'critical' | 'high', fixed?: string) => ({ pkg, id, severity, fixed })
  expect(byPackage([f('GHSA-a', 'critical', '16.3.3'), f('GHSA-b', 'critical', '16.4.1'), f('GHSA-c', 'high', '16.2.9'), f('GHSA-d', 'high')])).toEqual([
    'next@16.2.6 → GHSA-a critical, GHSA-b critical, GHSA-c high, and 1 more; 16.4.1 fixes all but 1',
  ])
})

test('no advisories pass; batches stay within OSV’s 1000 queries', async () => {
  batches.length = 0
  const many = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`pkg-${i}`, '1.0.0']))
  const outcome = await check({ 'package.json': DEPS, 'package-lock.json': lockOf(many) })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no critical or high advisories in 1500 package versions in package-lock.json (OSV)' })
  expect(batches).toEqual([1000, 500])
})

test('OSV down is an error', async () => {
  const back = setEnv({ STANDARDS_OSV_URL: 'http://127.0.0.1:1' })
  try {
    const down = await check({ 'package.json': DEPS, 'package-lock.json': lockOf({ react: '19.0.1' }) })
    expect(down.state).toBe('error')
    expect(down.evidence).toEndWith('nothing was audited')
  } finally {
    back()
  }
})
