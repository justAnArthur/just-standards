import { afterAll, describe, expect, test } from 'bun:test'
import { type Check, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'
import { manualOf } from '../../manual.ts'

// The item is a `crawl` check: its regexes, run through the engine over every page of the fixture site.
const { check } = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text()) as { check: Extract<Check, { kind: 'crawl' }> }
const meta = (content: string) => html(`<meta name="viewport" content="${content}">`)
const pages: Record<string, string> = {
  ok: 'width=device-width, initial-scale=1',
  zoomable: 'width=device-width, initial-scale=1.0, maximum-scale=5',
  capped: 'width=device-width, initial-scale=1, maximum-scale=1',
  cappedDecimal: 'width=device-width,maximum-scale=1.0',
  noScale: 'width=device-width, user-scalable=no',
  fixed: 'width=1024',
  shrunk: 'width=device-width, initial-scale=0.1',
}
const servers = Object.fromEntries(Object.entries(pages).map(([name, content]) => [name, site({ '/': meta(content) })]))
// the home page is right, an inner page turns zoom off
const innerOnly = site({ '/': meta(pages.ok as string), '/booking': meta(pages.noScale as string) })
// two tags: a clean one doesn't hide a bad one
const doubled = site({ '/': html(`<meta name="viewport" content="${pages.ok}"><meta name="viewport" content="${pages.capped}">`) })
afterAll(() => [...Object.values(servers), innerOnly, doubled].forEach(s => s.server.stop(true)))
const outcome = (server: ReturnType<typeof site>) => runCheck({ ...server.ctx(), item: { check } as LoadedItem })
const state = async (name: string) => (await outcome(servers[name] as ReturnType<typeof site>)).state

test('device width, zoom allowed', async () => {
  expect(await state('ok')).toBe('pass')
  expect(await state('zoomable')).toBe('pass')
})

test('zoom turned off or capped at 1, or a fixed width, fail', async () => {
  for (const name of ['capped', 'cappedDecimal', 'noScale', 'fixed']) expect([name, await state(name)]).toEqual([name, 'fail'])
})

test('junk: width=device-width beside a bogus initial-scale=0.1 fails', async () => {
  expect(await state('shrunk')).toBe('fail')
})

test('junk: a right viewport on the home page alone fails on the inner page', async () => {
  expect(await outcome(innerOnly)).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/booking') })
})

test('junk: a second, clean viewport tag does not hide one that turns zoom off', async () => {
  expect((await outcome(doubled)).state).toBe('fail')
})

describe('manual', () => {
  test('a met result still lists what a person checks: text-only zoom', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('text-only zoom')]))
  })
})
