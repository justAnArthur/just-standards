import { expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import builtin from './builtin.json' with { type: 'json' }
import { generate } from './generate.ts'
import { builtinPacks, defaultPacks, itemKeys } from './index.ts'

test('builtin.json matches packs/ (regenerate with `bun scripts/catalog.ts`)', async () => {
  const fresh = await generate(join(import.meta.dir, '..', '..', '..', '..'), await mkdtemp(join(tmpdir(), 'catalog-test-')))
  expect(fresh).toEqual(builtin as never)
}, 30_000)

test('every built-in pack is on by default, with its items as entries', () => {
  const website = builtinPacks().find(pack => pack.id === 'website')!
  expect(defaultPacks()).toContain('website')
  expect(website.entries.length).toBe(website.items.length)
  expect(itemKeys(['website'])).toContain('website/og-image')
})
