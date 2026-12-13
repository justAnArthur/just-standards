// Reading the built-in packs through the engine's CLI (Bun scripts and tests only; the app reads builtin.json).
import type { CliPack, CliWorkspace } from '../grid/index.ts'

/**
 * Keys that moved: an old `pack/item` to its new key, and a pack to the keys that moved out of it. `merged`: the old
 * keys of items merged into another (also in `items`), whose waivers and switches-off don't carry over.
 */
export interface Aliases {
  items: Record<string, string>
  packs: Record<string, string[]>
  merged?: string[]
}

const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)))

/** The packs `standards workspace` prints for an empty workspace, without recipes, sorted by id. */
export async function generate(emptyWorkspace: string): Promise<CliPack[]> {
  return (await generateWithRecipes(emptyWorkspace)).packs
}

/** The packs without recipes, and the recipes apart by `pack/item`: the grid never carries them, the item pane reads them. */
export async function generateWithRecipes(emptyWorkspace: string): Promise<{ packs: CliPack[]; recipes: Record<string, string>; aliases: Aliases }> {
  // The CLI of the engine this app depends on (the `just-standards` package): its packs are the built-in ones. Resolved
  // here, not at load: Next loads this module under Node, where there is no Bun.
  const standards = Bun.resolveSync('just-standards/cli', import.meta.dir)
  const cli = Bun.spawn(['bun', standards, 'workspace', '--json'], {
    env: { ...process.env, STANDARDS_WORKSPACE: emptyWorkspace },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, code] = await Promise.all([new Response(cli.stdout).text(), cli.exited])
  if (code !== 0) throw new Error(`standards workspace exited with ${code}: ${await new Response(cli.stderr).text()}`)
  const {
    packs,
    aliases = {},
    pack_aliases = {},
    merged = [],
  } = JSON.parse(out) as CliWorkspace & Partial<{ aliases: Record<string, string>; pack_aliases: Record<string, string[]>; merged: string[] }>
  const recipes: Record<string, string> = {}
  for (const pack of packs) for (const item of pack.items) if (item.recipe) recipes[item.key] = item.recipe
  return {
    packs: packs.map(pack => ({ ...pack, items: pack.items.map(({ recipe: _, ...item }) => item) })).sort((a, b) => a.id.localeCompare(b.id)),
    recipes: Object.fromEntries(Object.entries(recipes).sort(([a], [b]) => a.localeCompare(b))),
    // The engine lists a pack's moved keys in directory order, which differs between filesystems: sorted, the file is
    // the same wherever it is generated.
    aliases: {
      items: sorted(aliases),
      packs: sorted(Object.fromEntries(Object.entries(pack_aliases).map(([pack, keys]) => [pack, [...keys].sort()]))),
      merged: [...merged].sort(),
    },
  }
}
