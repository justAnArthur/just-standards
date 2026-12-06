// The catalog: the packs a business can adopt. For now the built-in ones, on by default; pack sources come in phase 4.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { type CliPack, toModel } from '../grid/index.ts'
import builtin from './builtin.json' with { type: 'json' }

const packs: LoadedPack[] = toModel({ dir: '', businesses: [], workers: [], packs: builtin as unknown as CliPack[] }).packs

/** Every built-in pack, with its items as entries. */
export const builtinPacks = (): LoadedPack[] => packs

/** The packs a new business adopts: every built-in one. */
export const defaultPacks = (): string[] => packs.map(pack => pack.id)

/** `pack/item` keys of the packs given (by id), at their latest version. */
export const itemKeys = (ids: string[]): string[] => packs.filter(pack => ids.includes(pack.id)).flatMap(pack => pack.entries.map(item => item.key))
export { generate } from './generate.ts'
