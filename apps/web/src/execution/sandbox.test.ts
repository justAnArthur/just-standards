import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CheckRequest } from './executor.ts'
import { checkCommands, ENGINE_DIR, lineSplitter, workspaceFiles } from './sandbox.ts'

const STANDARDS = join(import.meta.dir, '../../../../engine/cli/standards.ts')

const request = (patch: Partial<CheckRequest> = {}): CheckRequest => ({
  runId: 'run-1',
  business: { id: 'acme', name: 'Acme, Inc.: "the" shop', packs: ['website', 'repo@1'] },
  assets: [
    { id: 'site', kind: 'website', url: 'https://acme.example.com' },
    { id: 'code', kind: 'repo', repo: 'acme/www' },
  ],
  ...patch,
})

describe('workspace files', () => {
  test('the business file loads with the engine, its packs and assets as asked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-ws-'))
    try {
      for (const file of workspaceFiles(request())) {
        await mkdir(join(dir, file.path, '..'), { recursive: true })
        await writeFile(join(dir, file.path), file.content)
      }
      // The engine's own CLI reads it: its schema, and that every pack exists.
      const cli = Bun.spawn(['bun', STANDARDS, 'workspace', '--workspace', dir, '--json'], { stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
      expect(err).toBe('')
      expect(code).toBe(0)
      const { businesses } = JSON.parse(out) as { businesses: { id: string; name: string; packs: string[]; assets: unknown[] }[] }
      expect(businesses).toHaveLength(1)
      const [business] = businesses
      expect(business?.id).toBe('acme')
      expect(business?.name).toBe('Acme, Inc.: "the" shop')
      expect(business?.packs).toEqual(['website', 'repo@1'])
      expect(business?.assets).toEqual([
        { id: 'site', kind: 'website', url: 'https://acme.example.com' },
        { id: 'code', kind: 'repo', repo: 'acme/www' },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('one file, under businesses/, named by the business', () => {
    expect(workspaceFiles(request()).map(file => file.path)).toEqual(['businesses/acme.yml'])
  })
})

describe('check commands', () => {
  test('every item in one run when none are named', () => {
    expect(checkCommands(request())).toEqual([[`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', 'acme', '--json']])
  })

  test('one run per named item: the CLI takes a single --item', () => {
    const commands = checkCommands(request({ items: ['website/robots', 'repo/readme'] }))
    expect(commands.map(args => args.slice(-2))).toEqual([
      ['--item', 'website/robots'],
      ['--item', 'repo/readme'],
    ])
  })
})

describe('line splitter', () => {
  test('lines across chunk boundaries come out whole and in order', () => {
    const lines = lineSplitter()
    expect(lines.push('{"a":')).toEqual([])
    expect(lines.push('1}\n{"b"')).toEqual(['{"a":1}'])
    expect(lines.push(':2}\n{"c":3}\n')).toEqual(['{"b":2}', '{"c":3}'])
    expect(lines.end()).toEqual([])
  })

  test('a last line without a newline comes out at the end; CRLF and blank lines are dropped', () => {
    const lines = lineSplitter()
    expect(lines.push('one\r\n\n')).toEqual(['one'])
    expect(lines.push('two')).toEqual([])
    expect(lines.end()).toEqual(['two'])
    expect(lines.end()).toEqual([])
  })
})
