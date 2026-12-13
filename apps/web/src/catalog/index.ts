// The catalog: the packs a business can adopt. The built-in ones, on by default, and the packs of its pack sources;
// which of them each asset follows (adoption.ts).
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { z } from 'zod'
import { type CliPack, toModel } from '../grid/index.ts'
import builtin from './builtin.json' with { type: 'json' }
import recipes from './recipes.json' with { type: 'json' }

/** Packs as the engine prints them (items in place), shaped as the kit takes them (items as entries). */
export const toPacks = (cli: CliPack[]): LoadedPack[] => toModel({ dir: '', businesses: [], workers: [], packs: cli }).packs

const packs: LoadedPack[] = toPacks(builtin as unknown as CliPack[])

/** Every built-in pack, with its items as entries. */
export const builtinPacks = (): LoadedPack[] => packs

/** A built-in item's recipe (`recipe.md`), Markdown: how to make it pass. */
export const builtinRecipe = (key: string): string | undefined => (recipes as Record<string, string>)[key]

/**
 * The area and severity of every built-in item a free anonymous scan runs (`runs_on: anonymous`), by `pack/item`: the
 * scan page places each result as it lands, before the full report exists.
 */
export const anonymousItems = (): Record<string, { area: string; severity: string }> =>
  Object.fromEntries(
    PackAreas.parse(builtin).flatMap(pack =>
      pack.items.filter(item => item.runs_on === 'anonymous').map(item => [item.key, { area: pack.area, severity: item.severity }]),
    ),
  )

/** What anonymousItems reads of builtin.json, checked: a pack's area, and each item's key, where it runs and severity. */
const PackAreas = z.array(
  z.object({
    area: z.string(),
    items: z.array(z.object({ key: z.string(), runs_on: z.string(), severity: z.enum(['must', 'should', 'nice']) })),
  }),
)

/** The packs a new business adopts: every built-in one. */
export const defaultPacks = (): string[] => packs.map(pack => pack.id)

/** `pack/item` keys of the packs given (by id), at their latest version. */
export const itemKeys = (ids: string[], catalog: LoadedPack[] = packs): string[] =>
  catalog.filter(pack => ids.includes(pack.id)).flatMap(pack => pack.entries.map(item => item.key))
export {
  type AdoptingAsset,
  businessPacks,
  engineAdoption,
  type ItemState,
  KIND_TITLE,
  kindOf,
  normalizeOverrides,
  OFF_HERE,
  type Origin,
  type Override,
  type PackKind,
  type PackState,
  standardsOf,
} from './adoption.ts'
export { type Aliases, generate, generateWithRecipes } from './generate.ts'
export { applyAliases, type Renamed, resolveItem } from './rename.ts'
export { clashes, type ReadSource, readSource, sourceRepo } from './sources.ts'
