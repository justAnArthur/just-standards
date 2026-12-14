import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspace } from '../workspace/index.ts'
import { checkSources, lockSavedPage, SourceError } from './sources.ts'

/** A consolidated directive as EUR-Lex prints it, cut to a header and two articles. */
const directive = (extra = '', article = 'art_6') => `<!DOCTYPE html>
<html><head><title>Directive 2011/83/EU</title>${extra}<script>build=${Math.random()}</script></head>
<body><p class="hd-modifiers">02011L0083 — EN — 27.09.2026 — 006.001 — 1</p>
<div class="eli-subdivision" id="art_5"><p>Article 5. Information requirements for contracts other than distance or off-premises contracts.</p></div>
<div class="eli-subdivision" id="${article}"><p>Article 6. Information requirements for distance and off-premises contracts.</p></div>
</body></html>`

const CELEX = 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02011L0083-20260927'
let served = ''
const server = Bun.serve({
  port: 0,
  fetch: req =>
    new URL(req.url).pathname === '/blocked' ? new Response('', { status: 202 }) : new Response(served, { headers: { 'content-type': 'text/html' } }),
})
let dir = ''
const savedOn = new Date('2026-12-10T09:30:00Z')
const lockFile = () => join(dir, 'packs/law/sources.lock.json')

async function save(name: string, html: string) {
  const file = join(dir, 'saved', name)
  await Bun.write(file, html)
  await utimes(file, savedOn, savedOn)
  return file
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-saved-'))
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  await w('packs/law/pack.yml', 'id: law\nversion: 1\ntitle: Law\nitems: [info]\n')
  await w(
    'packs/law/items/info/item.yml',
    `id: info\nversion: 1\ntitle: info\nwhy: x\napplies_to: [repo]\ncategory: code\nsources:\n${[
      `${CELEX}#art_6`,
      `${server.url.origin}/mirror#art_6`,
      `${server.url.origin}/blocked#art_6`,
    ]
      .map(url => `  - { title: Directive, url: "${url}" }`)
      .join('\n')}\ncheck: { kind: repo, expect: [{ file: package.json }] }\n`,
  )
})
afterAll(async () => {
  server.stop(true)
  await rm(dir, { recursive: true, force: true })
})

const workspace = () => loadWorkspace(dir, join(dir, 'no-bundled-packs'))
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(SourceError)
  return (error as SourceError).message
}

test('a saved page locks only a URL an item of the pack cites, exactly as cited', async () => {
  const ws = await workspace()
  const file = await save('directive.html', directive())
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32016R0679', file }))).toContain(
    'no item of pack law cites',
  )
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_5`, file }))).toContain(`it cites ${CELEX}#art_6`)
  expect(await refusal(lockSavedPage(ws, { pack: 'nope', url: `${CELEX}#art_6`, file }))).toBe('no pack nope')
  expect(await Bun.file(lockFile()).exists()).toBe(false)
})

test('a saved page must be the cited page and hold its #fragment', async () => {
  const ws = await workspace()
  const other = await save('other.html', directive().replaceAll('02011L0083', '01998L0006'))
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file: other }))).toContain('lacks the CELEX number 02011L0083')
  const older = await save('older.html', directive().replace('27.09.2026', '13.06.2014'))
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file: older }))).toContain('consolidation date 27.09.2026')
  const elsewhere = await save('elsewhere.html', directive(`<link rel="canonical" href="${server.url.origin}/other-page">`))
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${server.url.origin}/mirror#art_6`, file: elsewhere }))).toContain(
    `it says it is ${server.url.origin}/other-page`,
  )
  const cut = await save('cut.html', directive('', 'art_7'))
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file: cut }))).toContain('has no #art_6')
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file: join(dir, 'saved/none.html') }))).toContain('no file')
  expect(await Bun.file(lockFile()).exists()).toBe(false)
})

test('the entry is hashed as a fetched page would be, and says it came from a page saved on that date', async () => {
  const ws = await workspace()
  const file = await save('directive.html', directive())
  const change = await lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file })
  expect(change).toMatchObject({ state: 'new', items: ['law/info'], saved_at: savedOn.toISOString() })
  const entry = (await Bun.file(lockFile()).json())[`${CELEX}#art_6`]
  expect(entry).toMatchObject({ via: 'saved-page', saved_at: savedOn.toISOString(), checked_at: savedOn.toISOString(), items: ['law/info'] })

  // the same page, served: `standards sources` finds it unchanged, so a saved page and a fetch compare like with like
  const mirror = await save('mirror.html', `<!-- saved from url=(0029)${server.url.origin}/mirror -->\n${directive()}`)
  await lockSavedPage(ws, { pack: 'law', url: `${server.url.origin}/mirror#art_6`, file: mirror })
  served = directive()
  const states = Object.fromEntries((await checkSources(ws, { packs: ['law'] })).map(c => [new URL(c.url).pathname, c.state]))
  expect(states['/mirror']).toBe('same')
})

test('a blocked re-check of a saved-page entry keeps it and says from when', async () => {
  const ws = await workspace()
  const file = await save(
    'blocked.html',
    `<html><head><meta property="og:url" content="${server.url.origin}/blocked"></head><body><p id="art_6">Article 6.</p></body></html>`,
  )
  await lockSavedPage(ws, { pack: 'law', url: `${server.url.origin}/blocked#art_6`, file })
  const before = (await Bun.file(lockFile()).json())[`${server.url.origin}/blocked#art_6`]
  const blocked = (await checkSources(ws, { packs: ['law'], add: true })).find(c => c.url.includes('/blocked'))
  expect(blocked).toMatchObject({ state: 'blocked', status: 202, saved_at: savedOn.toISOString() })
  expect((await Bun.file(lockFile()).json())[`${server.url.origin}/blocked#art_6`]).toEqual(before)
})

test('a saved page that differs from the lock leaves it, until --update', async () => {
  const ws = await workspace()
  const amended = await save('amended.html', directive().replace('Article 6.', 'Article 6, as amended.'))
  const url = `${CELEX}#art_6`
  const locked = (await Bun.file(lockFile()).json())[url].sha256
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended })).state).toBe('changed')
  expect((await Bun.file(lockFile()).json())[url].sha256).toBe(locked)
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended, update: true })).state).toBe('changed')
  expect((await Bun.file(lockFile()).json())[url].sha256).not.toBe(locked)
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended })).state).toBe('same')
})
