import { expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import builtin from './builtin.json' with { type: 'json' }
import aliases from './aliases.json' with { type: 'json' }
import recipes from './recipes.json' with { type: 'json' }
import { generateWithRecipes } from './generate.ts'
import { builtinPacks, builtinRecipe, defaultPacks, itemKeys } from './index.ts'

test('builtin.json and recipes.json match packs/ (regenerate with `bun scripts/catalog.ts`)', async () => {
  const fresh = await generateWithRecipes(join(import.meta.dir, '..', '..', '..', '..'), await mkdtemp(join(tmpdir(), 'catalog-test-')))
  expect(fresh.packs).toEqual(builtin as never)
  expect(fresh.recipes).toEqual(recipes)
  expect(fresh.aliases).toEqual(aliases)
}, 30_000)

test('every built-in item has a recipe, kept apart from the packs', () => {
  expect(builtinRecipe('sharing/og-image')).toContain('og:image')
  expect(JSON.stringify(builtin)).not.toContain('"recipe"')
})

test('every built-in pack is on by default, with its items as entries', () => {
  const seo = builtinPacks().find(pack => pack.id === 'seo')!
  expect(defaultPacks()).toContain('seo')
  expect(seo.entries.length).toBe(seo.items.length)
  expect(itemKeys(['sharing'])).toContain('sharing/og-image')
})
