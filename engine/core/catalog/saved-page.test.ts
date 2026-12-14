import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspace } from '../workspace/index.ts'
import { checkSources, lockSavedPage, SourceError } from './sources.ts'

/** A consolidated directive as EUR-Lex prints it, cut to a header and two articles. */
const directive = ({ head = '', article = 'art_6', lang = 'en', header = '02011L0083 — EN — 27.09.2026' } = {}) => `<!DOCTYPE html>
<html lang="${lang}"><head><title>Directive 2011/83/EU</title>${head}<script>build=${Math.random()}</script></head>
<body><p class="hd-modifiers">${header} — 006.001 — 1</p>
<div class="eli-subdivision" id="art_5"><p>Article 5. Information requirements for contracts other than distance or off-premises contracts.</p></div>
<div class="eli-subdivision" id="${article}"><p>Article 6. Information requirements for distance and off-premises contracts.</p></div>
</body></html>`

const CELEX = 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02011L0083-20260927'
const REGULATION = 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32024R3228'
let served = ''
const server = Bun.serve({
  port: 0,
  fetch: req =>
    new URL(req.url).pathname === '/blocked' ? new Response('', { status: 202 }) : new Response(served, { headers: { 'content-type': 'text/html' } }),
})
let dir = ''
const savedOn = new Date('2026-12-10T09:30:00Z')
const lockFile = (pack = 'law') => join(dir, `packs/${pack}/sources.lock.json`)
const lockOf = async (pack = 'law') => await Bun.file(lockFile(pack)).json()
const CLI = join(import.meta.dir, '../../cli/standards.ts')

async function save(name: string, html: string, on = savedOn) {
  const file = join(dir, 'saved', name)
  await Bun.write(file, html)
  await utimes(file, on, on)
  return file
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-saved-'))
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  const pack = (id: string, urls: string[]) =>
    Promise.all([
      w(`packs/${id}/pack.yml`, `id: ${id}\nversion: 1\ntitle: ${id}\nitems: [info]\n`),
      w(
        `packs/${id}/items/info/item.yml`,
        `id: info\nversion: 1\ntitle: info\nwhy: x\napplies_to: [repo]\ncategory: code\nsources:\n${urls
          .map(url => `  - { title: Directive, url: "${url}" }`)
          .join('\n')}\ncheck: { kind: repo, expect: [{ file: package.json }] }\n`,
      ),
    ])
  // EUR-Lex sources, which these tests never fetch; and local ones that `standards sources` does
  await pack('law', [`${CELEX}#art_6`, REGULATION])
  await pack('local', [`${server.url.origin}/mirror#art_6`, `${server.url.origin}/blocked#art_6`])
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

test('a saved page must be a plain HTML save of the cited page, in its language, with its #fragment, saved in the past', async () => {
  const ws = await workspace()
  const url = `${CELEX}#art_6`
  const refused = async (name: string, html: string, on?: Date) => refusal(lockSavedPage(ws, { pack: 'law', url, file: await save(name, html, on) }))
  expect(await refused('other.html', directive({ header: '01998L0006 — EN — 27.09.2026' }))).toContain('lacks the header 02011L0083 — EN — 27.09.2026')
  expect(await refused('older.html', directive({ header: '02011L0083 — EN — 13.06.2014' }))).toContain('lacks the header')
  // the document's number and date, but outside its header: an info page or a list of versions
  expect(await refused('info.html', `<html lang="en"><body><p>CELEX number: 02011L0083. Versions: 27.09.2026</p><p id="art_6"></p></body></html>`)).toContain(
    'lacks the header',
  )
  // a header that fits does not outweigh a canonical that names another page
  expect(await refused('elsewhere.html', directive({ head: '<link rel="canonical" href="https://eur-lex.europa.eu/eli/dir/2011/83/oj">' }))).toContain(
    'it says it is https://eur-lex.europa.eu/eli/dir/2011/83/oj',
  )
  expect(await refused('german.html', directive({ lang: 'de' }))).toContain('it is in de, and the URL cites the EN text')
  expect(await refused('german-header.html', directive({ header: '02011L0083 — DE — 27.09.2026' }))).toContain('lacks the header')
  expect(await refused('page.mhtml', `From: <Saved by Blink>\r\nSnapshot-Content-Location: ${CELEX}\r\nMIME-Version: 1.0\r\n\r\n${directive()}`)).toContain(
    'MHTML archive. Save it from your browser as "Webpage, HTML Only"',
  )
  expect(await refused('complete.html', directive({ head: '<link rel="stylesheet" href="./Directive_files/eurlex.css">' }))).toContain(
    '"Webpage, Complete" save',
  )
  expect(await refused('cut.html', directive({ article: 'art_7' }))).toContain('has no #art_6')
  expect(await refused('future.html', directive(), new Date(Date.now() + 86_400_000))).toContain('in the future')
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url, file: join(dir, 'saved/none.html') }))).toContain('no file')
  expect(await Bun.file(lockFile()).exists()).toBe(false)
})

test('an EUR-Lex URL without a fragment or a date still needs the document header, not the number anywhere', async () => {
  const ws = await workspace()
  const info = await save('regulation-info.html', `<html lang="en"><body><h1>Document 32024R3228</h1><p>CELEX number: 32024R3228 — EN</p></body></html>`)
  expect(await refusal(lockSavedPage(ws, { pack: 'law', url: REGULATION, file: info }))).toContain('lacks the header 32024R3228 — EN — <date>')
  const text = await save('regulation.html', `<html lang="en"><body><p>32024R3228 — EN — 19.12.2024</p><p>Article 1</p></body></html>`)
  expect((await lockSavedPage(ws, { pack: 'law', url: REGULATION, file: text })).state).toBe('new')
})

test('the entry says it came from a page saved on that date, read now', async () => {
  const ws = await workspace()
  const start = Date.now()
  const change = await lockSavedPage(ws, { pack: 'law', url: `${CELEX}#art_6`, file: await save('directive.html', directive()) })
  expect(change).toMatchObject({ state: 'new', items: ['law/info'], saved_at: savedOn.toISOString() })
  const entry = (await lockOf())[`${CELEX}#art_6`]
  expect(entry).toMatchObject({ via: 'saved-page', saved_at: savedOn.toISOString(), items: ['law/info'] })
  expect(Date.parse(entry.checked_at)).toBeGreaterThanOrEqual(start - 1000)
})

test('a page saved with a BOM and CRLF line ends hashes as the page served; a fetch that matches confirms it', async () => {
  const ws = await workspace()
  const html = directive({ head: '' }).replace('Directive 2011/83/EU', 'Mirror')
  const url = `${server.url.origin}/mirror#art_6`
  const file = await save('mirror.html', `\uFEFF<!-- saved from url=(0029)${server.url.origin}/mirror -->\r\n${html.replaceAll('\n', '\r\n')}`)
  await lockSavedPage(ws, { pack: 'local', url, file })
  const locked = (await lockOf('local'))[url]
  served = html
  await Bun.sleep(5) // so the fetch's checked_at is later than the lock's
  const change = (await checkSources(ws, { packs: ['local'], add: true })).find(c => c.url === url)
  expect(change?.state).toBe('same')
  const confirmed = (await lockOf('local'))[url]
  expect(confirmed).toMatchObject({ sha256: locked.sha256, via: 'saved-page', saved_at: savedOn.toISOString() })
  expect(Date.parse(confirmed.checked_at)).toBeGreaterThan(Date.parse(locked.checked_at))
})

test('a fetch that differs from a saved-page entry is changed, and says the entry came from a saved page', async () => {
  const ws = await workspace()
  const url = `${server.url.origin}/mirror#art_6`
  served = served.replace('Article 6.', 'Article 6, as amended.')
  const change = (await checkSources(ws, { packs: ['local'], add: true })).find(c => c.url === url)
  expect(change).toMatchObject({ state: 'changed', saved_at: savedOn.toISOString() })
  expect((await lockOf('local'))[url].via).toBe('saved-page')
})

test('a blocked re-check of a saved-page entry keeps it and says from when', async () => {
  const ws = await workspace()
  const url = `${server.url.origin}/blocked#art_6`
  const file = await save(
    'blocked.html',
    `<html><head><meta property="og:url" content="${server.url.origin}/blocked"></head><body><p id="art_6">Article 6.</p></body></html>`,
  )
  await lockSavedPage(ws, { pack: 'local', url, file })
  const before = (await lockOf('local'))[url]
  const blocked = (await checkSources(ws, { packs: ['local'], add: true })).find(c => c.url === url)
  expect(blocked).toMatchObject({ state: 'blocked', status: 202, saved_at: savedOn.toISOString() })
  expect((await lockOf('local'))[url]).toEqual(before)
})

test('a page that names no URL, on a site without a document header, is refused', async () => {
  const ws = await workspace()
  const file = await save('bare.html', '<html><body><p id="art_6">Article 6.</p></body></html>')
  expect(await refusal(lockSavedPage(ws, { pack: 'local', url: `${server.url.origin}/blocked#art_6`, file }))).toContain('it names no URL')
})

test('a saved page that differs from the lock leaves it, until --update', async () => {
  const ws = await workspace()
  const amended = await save('amended.html', directive().replace('Article 6.', 'Article 6, as amended.'))
  const url = `${CELEX}#art_6`
  const locked = (await lockOf())[url].sha256
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended })).state).toBe('changed')
  expect((await lockOf())[url].sha256).toBe(locked)
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended, update: true })).state).toBe('changed')
  expect((await lockOf())[url].sha256).not.toBe(locked)
  expect((await lockSavedPage(ws, { pack: 'law', url, file: amended })).state).toBe('same')
})

test('standards sources --from-file: its arguments, its refusals and what it prints', async () => {
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn(['bun', CLI, 'sources', '--workspace', dir, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, STANDARDS_WORKSPACE: dir },
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }
  const file = await save('cli.html', directive().replace('Article 5.', 'Article 5, again.'))
  const url = `${CELEX}#art_6`
  const usage = await cli('--pack', 'law', '--from-file', file, '--url', url)
  expect(usage).toMatchObject({ code: 1, out: '' })
  expect(usage.err).toContain('usage: standards sources --add|--update --pack <id> --from-file <saved.html> --url <cited url>')
  expect((await cli('--add', '--pack', 'law', '--pack', 'local', '--from-file', file, '--url', url)).err).toContain('usage:')
  expect((await cli('--add', '--pack', 'law', '--from-file', file)).err).toContain('usage:')
  const uncited = await cli('--add', '--pack', 'law', '--from-file', file, '--url', `${CELEX}#art_5`)
  expect(uncited.code).toBe(1)
  expect(uncited.err).toContain('no item of pack law cites')
  const changed = await cli('--add', '--pack', 'law', '--from-file', file, '--url', url, '--json')
  expect(changed.code).toBe(0)
  expect(JSON.parse(changed.out)).toMatchObject({ pack: 'law', url, state: 'changed', saved_at: savedOn.toISOString() })
  const updated = await cli('--update', '--pack', 'law', '--from-file', file, '--url', url, '--json')
  expect(JSON.parse(updated.out).state).toBe('changed')
  expect(JSON.parse((await cli('--add', '--pack', 'law', '--from-file', file, '--url', url, '--json')).out).state).toBe('same')
})
