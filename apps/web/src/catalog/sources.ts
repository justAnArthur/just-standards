// Pack sources: a git repo of packs on GitHub, read at one commit. Only `pack.yml`, `item.yml` and `recipe.md` are
// read, as data (the first two checked against the shape the engine loads); check code stays in the repo, for the sandbox.
import type { LoadedItem } from '@justanarthur/modo-ui-standards'
import { parse } from 'yaml'
import { z } from 'zod'
import type { GithubApi } from '../github/index.ts'
import type { CliPack } from '../grid/index.ts'

/** `owner/name` from what someone pastes: `owner/name`, a github.com URL, with `.git` or a `/tree/<ref>` path. */
export function sourceRepo(input: string): { repo: string; ref?: string } {
  const text = input.trim().replace(/\.git$/, '')
  const match =
    text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\/tree\/([\w./-]+))?\/?$/i) ??
    text.match(/^git@github\.com:([\w.-]+)\/([\w.-]+)$/i) ??
    text.match(/^([\w.-]+)\/([\w.-]+)$/)
  if (!match || [match[1], match[2]].some(part => /^\.+$/.test(part!))) throw new Error('a pack source is a GitHub repo: owner/name or its URL')
  return { repo: `${match[1]}/${match[2]}`, ...(match[3] ? { ref: match[3] } : {}) }
}

const Id = z.string().regex(/^[a-z0-9-]+$/)
const PackFile = z.object({
  id: Id,
  version: z.number().int().positive(),
  title: z.string(),
  description: z.string().optional(),
  items: z.array(z.union([z.string(), z.object({ id: z.string(), since: z.number().int().positive() })])),
  changelog: z.array(z.object({ version: z.number(), date: z.union([z.string(), z.date()]).transform(String), notes: z.string() })).default([]),
})
const ItemFile = z
  .object({
    id: Id,
    version: z.number().int().positive(),
    title: z.string(),
    label: z.string().max(20).optional(),
    why: z.string(),
    applies_to: z.array(z.string()).min(1),
    category: z.string(),
    severity: z.enum(['must', 'should', 'nice']).default('should'),
    sources: z.array(z.object({ title: z.string(), url: z.string() })).default([]),
    check: z.object({ kind: z.string() }).passthrough(),
  })
  .passthrough()

/** The longest recipe kept: a page of Markdown. */
const RECIPE_MAX = 40_000

/** The most items a source may hold: past this it isn't a pack source. */
const MAX_FILES = 600

export interface ReadSource {
  repo: string
  /** GitHub's id of the repo. */
  repoId: number
  sha: string
  private: boolean
  packs: CliPack[]
}

/** Reads a source's packs at `ref` (its default branch when left out); `token` reaches a private repo. */
export async function readSource(api: GithubApi, repo: string, ref: string | undefined, token?: string): Promise<ReadSource> {
  const meta = await api.repo(repo, token)
  const sha = await api.commitSha(meta.full_name, ref ?? meta.default_branch, token)
  const files = await api.files(meta.full_name, sha, token)
  const packFiles = files.filter(file => /^packs\/[a-z0-9-]+\/pack\.yml$/.test(file.path))
  if (!packFiles.length) throw new Error(`${meta.full_name} has no packs/<pack>/pack.yml`)
  const itemFiles = files.filter(file => /^packs\/[a-z0-9-]+\/items\/[a-z0-9-]+\/item\.yml$/.test(file.path))
  const recipeFiles = new Map(
    files.flatMap(file => {
      const match = file.path.match(/^packs\/([a-z0-9-]+)\/items\/([a-z0-9-]+)\/recipe\.md$/)
      return match ? [[`${match[1]}/${match[2]}`, file] as const] : []
    }),
  )
  if (packFiles.length + itemFiles.length > MAX_FILES) throw new Error(`${meta.full_name} has more than ${MAX_FILES} packs and items`)
  const read = async (file: { path: string; sha: string }) => {
    try {
      return parse(await api.blob(meta.full_name, file.sha, token)) as unknown
    } catch (error) {
      throw new Error(`${file.path}: ${error instanceof Error ? error.message : error}`, { cause: error })
    }
  }
  const items = new Map<string, z.infer<typeof ItemFile>>()
  await Promise.all(
    itemFiles.map(async file => {
      const [, pack, id] = file.path.match(/^packs\/([^/]+)\/items\/([^/]+)\//)!
      const parsed = ItemFile.safeParse(await read(file))
      if (!parsed.success) throw new Error(`${file.path}: ${parsed.error.issues[0]?.message ?? 'not an item'}`)
      const recipe = recipeFiles.get(`${pack}/${id}`)
      items.set(`${pack}/${id}`, { ...parsed.data, ...(recipe ? { recipe: (await api.blob(meta.full_name, recipe.sha, token)).slice(0, RECIPE_MAX) } : {}) })
    }),
  )
  const packs = await Promise.all(
    packFiles.map(async file => {
      const parsed = PackFile.safeParse(await read(file))
      if (!parsed.success) throw new Error(`${file.path}: ${parsed.error.issues[0]?.message ?? 'not a pack'}`)
      const pack = parsed.data
      const loaded: LoadedItem[] = pack.items.map(entry => {
        const { id, since } = typeof entry === 'string' ? { id: entry, since: 1 } : entry
        const item = items.get(`${pack.id}/${id}`)
        if (!item) throw new Error(`pack ${pack.id} lists ${id}, but packs/${pack.id}/items/${id}/item.yml isn't there`)
        return { ...item, pack: pack.id, key: `${pack.id}/${id}`, since } as unknown as LoadedItem
      })
      return { id: pack.id, version: pack.version, title: pack.title, description: pack.description, changelog: pack.changelog, items: loaded } as CliPack
    }),
  )
  return { repo: meta.full_name, repoId: meta.id, sha, private: meta.private, packs: packs.sort((a, b) => a.id.localeCompare(b.id)) }
}

/** Pack ids a source would share with packs the business already has: the engine loads none of them twice. */
export function clashes(source: { packs: { id: string }[] }, taken: { id: string; from: string }[]): string[] {
  const owner = new Map(taken.map(pack => [pack.id, pack.from]))
  return source.packs.flatMap(pack => (owner.has(pack.id) ? [`${pack.id} is also in ${owner.get(pack.id)}`] : []))
}
