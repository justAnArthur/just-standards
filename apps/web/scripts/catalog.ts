// `bun scripts/catalog.ts`: writes src/catalog/builtin.json, the built-in packs as data, and recipes.json, their
// recipes by `pack/item` (read on the server for an item's pane, never sent with the grid), from the engine's own
// `standards workspace` on an empty workspace. A test fails when the files and packs/ disagree.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateWithRecipes } from '../src/catalog/index.ts'

const root = join(import.meta.dir, '..', '..', '..')
const { packs: catalog, recipes } = await generateWithRecipes(root, await mkdtemp(join(tmpdir(), 'standards-catalog-')))
await Bun.write(join(import.meta.dir, '..', 'src', 'catalog', 'builtin.json'), `${JSON.stringify(catalog, null, 1)}\n`)
await Bun.write(join(import.meta.dir, '..', 'src', 'catalog', 'recipes.json'), `${JSON.stringify(recipes, null, 1)}\n`)
console.log(`${catalog.length} packs, ${catalog.reduce((n, pack) => n + pack.items.length, 0)} items`)
