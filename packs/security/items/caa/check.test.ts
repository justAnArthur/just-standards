import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import caa, { parseCaa } from './check.ts'

// CAA records by name, answered over a fake DNS-over-HTTPS
const records: Record<string, string[]> = {
  'acme.test': ['0 issue "letsencrypt.org"', '0 issue "pki.goog; cansignhttpexchanges=yes"', '0 iodef "mailto:sec@acme.test"'],
  'reports.test': ['0 iodef "mailto:sec@reports.test"'],
  'closed.test': ['0 issue ";"'],
}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const name = new URL(request.url).searchParams.get('name') ?? ''
    if (name === 'broken.test') return Response.json({ Status: 2 })
    return Response.json({ Status: 0, Answer: (records[name] ?? []).map(data => ({ type: 257, data })) })
  },
})
beforeAll(() => {
  process.env.STANDARDS_DOH_URL = `http://localhost:${server.port}/dns`
})
afterAll(() => {
  delete process.env.STANDARDS_DOH_URL
  server.stop(true)
})
const run = (host: string) => caa({ asset: { id: 'site', kind: 'website', url: `https://${host}/` } } as Context)

test('parses a record', () => {
  expect(parseCaa('0 issue "letsencrypt.org"')).toEqual({ tag: 'issue', value: 'letsencrypt.org' })
  expect(parseCaa('128 issuewild ";"')).toEqual({ tag: 'issuewild', value: ';' })
})

test("a host inherits its domain's issue records and passes", async () => {
  expect(await run('www.acme.test')).toEqual({
    state: 'pass',
    evidence: 'CAA of acme.test (inherited by www.acme.test) lets only letsencrypt.org, pki.goog issue',
  })
})

test('no CAA anywhere up the tree fails', async () => {
  expect((await run('www.none.test')).evidence).toBe('no CAA record on www.none.test or any parent, so any CA may issue a certificate for it')
})

test('junk: an iodef alone restricts nothing and fails', async () => {
  expect((await run('reports.test')).evidence).toBe('CAA of reports.test has only iodef, which restricts no CA')
})

test('issue ";" alone forbids every CA and fails', async () => {
  expect((await run('closed.test')).evidence).toContain('lets no CA issue a certificate')
})

test('a resolver failure is an error', async () => {
  expect((await run('broken.test')).state).toBe('error')
})
