// A check run is one look at a site: its items share what they read, and the next look, in the same process or another
// command, reads it again.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { loadWorkspace, type Workspace } from '../workspace/index.ts'
import { cellsOf, checkBusiness, checkCell } from './cells.ts'
import { runCheck } from './kinds/index.ts'

const CLI = join(import.meta.dir, '../../cli/standards.ts')

let title = 'First'
const asked: string[] = []
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    asked.push(pathname)
    return pathname === '/'
      ? new Response(`<!doctype html><title>${title}</title><h1>Acme</h1>`, { headers: { 'content-type': 'text/html' } })
      : new Response('not found', { status: 404 })
  },
})
const homeReads = () => asked.filter(path => path === '/').length

const item = (id: string, select: string, extra = '') => `id: ${id}
version: 1
title: Item ${id}
why: For the test.
applies_to: [website]
tags: [seo]
${extra}check: { kind: crawl, pages: 2, expect: [{ select: ${select}, matches: "First|Acme" }] }
`

let dir = ''
let ws: Workspace

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-check-run-'))
  for (const id of ['acme', 'other'])
    await Bun.write(
      join(dir, `businesses/${id}.yml`),
      JSON.stringify({ id, name: id, assets: [{ id: 'site', kind: 'website', url: `http://localhost:${server.port}` }], packs: ['house'] }),
    )
  await Bun.write(join(dir, 'packs/house/pack.yml'), 'id: house\nversion: 1\ntitle: House\nitems: [titles, headings]\n')
  await Bun.write(join(dir, 'packs/house/items/titles/item.yml'), item('titles', 'title'))
  await Bun.write(join(dir, 'packs/house/items/headings/item.yml'), item('headings', 'h1'))
  ws = await loadWorkspace(dir)
})

beforeEach(() => {
  title = 'First'
  asked.length = 0
})

afterAll(async () => {
  server.stop(true)
  await rm(dir, { recursive: true, force: true })
})

const business = () => ws.businesses.find(b => b.id === 'acme')!
const check = () => checkBusiness(ws, business(), cellsOf(business(), ws), () => {})

test('the items of a check share one crawl, and the next check crawls again', async () => {
  await check()
  expect(homeReads()).toBe(1)
  await check()
  expect(homeReads()).toBe(2)
})

test('a cell checked on its own keeps nothing: the next one reads the site as it is then', async () => {
  const titles = cellsOf(business(), ws).find(cell => cell.item.key === 'house/titles')!
  expect((await checkCell(business(), titles)).state).toBe('pass')
  title = 'Second'
  expect((await checkCell(business(), titles)).state).toBe('fail')
  expect(homeReads()).toBe(2)
})

test('standards check reads a site once per command, for every business that has it, and the next command again', async () => {
  const command = async () => {
    const proc = Bun.spawn(['bun', CLI, 'check', '--json', '--workspace', dir], { env: { ...process.env }, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    expect([code, stderr]).toEqual([0, ''])
    expect(stdout.match(/"state":"pass"/g)).toHaveLength(4)
  }
  await command()
  expect(homeReads()).toBe(1)
  await command()
  expect(homeReads()).toBe(2)
})

test('a repo read on GitHub is read again by the next check', async () => {
  const fake = join(dir, 'gh')
  const answer = join(dir, 'answer.json')
  await Bun.write(fake, `#!/bin/sh\ncat '${answer}'\n`)
  await chmod(fake, 0o755)
  const describe = (description: string) => Bun.write(answer, JSON.stringify({ data: { repository: { description, repositoryTopics: { nodes: [] } } } }))
  const read = () =>
    runCheck({
      business: business(),
      asset: { id: 'repo', kind: 'repo', repo: 'acme/site' } as never,
      item: { key: 'house/about', check: { kind: 'github', expect: [{ field: 'description', equals: 'New' }] } } as never,
    })
  const restore = setEnv({ STANDARDS_GH_BIN: fake })
  try {
    await describe('Old')
    expect(await read()).toMatchObject({ state: 'fail' })
    await describe('New')
    expect(await read()).toMatchObject({ state: 'pass' })
  } finally {
    restore()
  }
})
