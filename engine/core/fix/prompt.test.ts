import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import engine from '../../../package.json' with { type: 'json' }
import { loadWorkspace, type Workspace } from '../workspace/index.ts'
import { fixPrompt, packLocation, specOf } from './prompt.ts'

let dir = ''
let ws: Workspace

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prompt-'))
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    'id: acme\nname: Acme\nassets:\n  - { id: site, kind: website, url: "https://acme.example" }\npacks: [seo]\n',
  )
  ws = await loadWorkspace(dir)
})
afterAll(() => rm(dir, { recursive: true, force: true }))

const business = () => ws.businesses[0]!
const recipeLine = (prompt: string) => prompt.split('\n').find(line => line.startsWith('Files the recipe names'))

test('a printed prompt names a built-in pack by its released folder, never this machine’s', async () => {
  const prompt = await fixPrompt(ws, business(), 'site', ['seo/robots'], 'fix/robots')
  expect(recipeLine(prompt)).toBe(
    `Files the recipe names are in its pack: https://github.com/justAnArthur/just-standards/tree/just-standards@${engine.version}/packs/seo.`,
  )
  expect(prompt).not.toContain(ws.packs.get('seo')!.dir)
  expect(await specOf(ws, business(), 'site')).not.toContain(ws.packs.get('seo')!.dir)
})

test('a fix run on this machine gets the pack’s folder, which its worker reads', async () => {
  const prompt = await fixPrompt(ws, business(), 'site', ['seo/robots'], 'fix/robots', { packFiles: 'local' })
  expect(recipeLine(prompt)).toBe(`Files the recipe names are in its pack: \`${ws.packs.get('seo')!.dir}\`.`)
})

test('packs from a source or the workspace are named without a path', () => {
  const pack = { ...ws.packs.get('seo')!, dir: '/home/someone/standards/packs/seo' }
  expect(packLocation({ ...pack, source: 'workspace' }, 'portable')).toBe('`packs/seo` in the standards workspace')
  expect(packLocation({ ...pack, source: 'acme' }, 'portable')).toBe('`packs/seo` in the `acme` pack source')
})

test('an app of a monorepo is named by its folder; an asset that is the whole repo is not', async () => {
  const folder = (prompt: string) => prompt.split('\n').find(line => line.startsWith('- Its folder:'))
  expect(folder(await fixPrompt(ws, business(), 'site', ['seo/robots'], 'fix/robots', { app_dir: 'apps/www' }))).toStartWith(
    '- Its folder: `apps/www`. The checks read the code there; you are at the root of the whole repo',
  )
  expect(folder(await fixPrompt(ws, business(), 'site', ['seo/robots'], 'fix/robots'))).toBeUndefined()
})

test('dependencies installed below the root name their folder, installed or failed; at the root they name none', async () => {
  const line = async (setup: { command: string; ok: boolean; dir?: string; error?: string }) =>
    (await fixPrompt(ws, business(), 'site', ['seo/robots'], 'fix/robots', { setup })).split('\n').find(line => line.startsWith('- Dependencies:'))
  const command = 'bun install --frozen-lockfile'
  expect(await line({ command, ok: true, dir: 'apps/api' })).toBe(`- Dependencies: installed with \`${command}\` in \`apps/api\``)
  expect(await line({ command, ok: true })).toBe(`- Dependencies: installed with \`${command}\``)
  expect(await line({ command, ok: false, dir: 'apps/api', error: 'no' })).toStartWith(`- Dependencies: \`${command}\` in \`apps/api\` failed`)
})
