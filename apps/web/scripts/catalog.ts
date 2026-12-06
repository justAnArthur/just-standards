// `bun scripts/catalog.ts`: writes src/catalog/builtin.json, the built-in packs as data, from the engine's own
// `standards workspace` on an empty workspace. Recipes stay out (fix prompts are built on a machine). A test fails
// when the file and packs/ disagree.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generate } from '../src/catalog/index.ts'

const root = join(import.meta.dir, '..', '..', '..')
const catalog = await generate(root, await mkdtemp(join(tmpdir(), 'standards-catalog-')))
await Bun.write(join(import.meta.dir, '..', 'src', 'catalog', 'builtin.json'), `${JSON.stringify(catalog, null, 1)}\n`)
console.log(`${catalog.length} packs, ${catalog.reduce((n, pack) => n + pack.items.length, 0)} items`)
