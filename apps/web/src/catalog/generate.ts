// Reading the built-in packs through the engine's CLI (Bun scripts and tests only; the app reads builtin.json).
import type { CliPack, CliWorkspace } from '../grid/index.ts'

/** The packs `standards workspace` prints for an empty workspace, without recipes, sorted by id. */
export async function generate(root: string, emptyWorkspace: string): Promise<CliPack[]> {
  const cli = Bun.spawn(['bun', `${root}/engine/cli/standards.ts`, 'workspace', '--json'], {
    env: { ...process.env, STANDARDS_WORKSPACE: emptyWorkspace },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, code] = await Promise.all([new Response(cli.stdout).text(), cli.exited])
  if (code !== 0) throw new Error(`standards workspace exited with ${code}: ${await new Response(cli.stderr).text()}`)
  const { packs } = JSON.parse(out) as CliWorkspace
  return packs.map(pack => ({ ...pack, items: pack.items.map(({ recipe: _, ...item }) => item) })).sort((a, b) => a.id.localeCompare(b.id))
}
