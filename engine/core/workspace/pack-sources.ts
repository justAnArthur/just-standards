import { lstat, mkdir, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { fetchLfs, run } from '../shell/index.ts'
import { SDK_VERSION } from './version.ts'
import { ConfigError, expandHome, parseWith } from './load.ts'

/**
 * Where a workspace's packs come from, besides the ones this repo ships. `<workspace>/packs.yml` lists them:
 *
 *   - id: justanarthur
 *     path: ~/Projects/justanarthur/standards-justanarthur   # a local checkout, used as it is
 *   - id: acme
 *     git: https://github.com/acme/standards.git              # cloned into .state/pack-sources/acme
 *     ref: v1.2.0                                             # a tag, branch or commit; the default branch if left out
 *
 * A source is any folder with `packs/<pack>/pack.yml` and, optionally, `standards.yml` (`sdk: 1`, the SDK major its
 * checks are written against). Its checks import only `just-standards/sdk`, which resolves to this engine.
 */
export const PackSource = z
  .object({
    // the engine's own packs and the workspace's go by these: a source so named would pass for one of them
    id: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .refine(
        id => id !== 'built-in' && id !== 'workspace',
        "built-in and workspace are the engine's own packs and the workspace's: give the source another id",
      ),
    path: z.string().optional(),
    git: z.string().optional(),
    ref: z.string().optional(),
  })
  .strict()
  .refine(source => !!source.path !== !!source.git, 'give exactly one of path and git')
export type PackSource = z.infer<typeof PackSource>

const Manifest = z.object({ sdk: z.number().int().positive().default(SDK_VERSION) }).passthrough()

/** The engine's own folder: what `just-standards` resolves to inside a source. */
export const ENGINE_ROOT = resolve(import.meta.dir, '../../..')

export async function readSources(root: string): Promise<PackSource[]> {
  const file = join(root, 'packs.yml')
  if (!(await Bun.file(file).exists())) return []
  let data: unknown
  try {
    data = Bun.YAML.parse(await Bun.file(file).text()) ?? []
  } catch (error) {
    throw new ConfigError(`${file}: ${(error as Error).message}`)
  }
  const sources = parseWith(PackSource.array(), data, file)
  const ids = sources.map(source => source.id)
  const twice = ids.find((id, at) => ids.indexOf(id) !== at)
  if (twice) throw new ConfigError(`${file}: source ${twice} is listed twice`)
  return sources
}

export const sourceDir = (root: string, source: PackSource) =>
  source.path ? resolve(root, expandHome(source.path)) : join(root, '.state', 'pack-sources', source.id)

/**
 * The source's `packs/` folder, ready to load: it exists, its SDK major is one this engine serves, and
 * `just-standards` resolves inside it (a link to this engine, unless the source installed its own).
 */
export async function prepareSource(root: string, source: PackSource) {
  const dir = sourceDir(root, source)
  const packs = join(dir, 'packs')
  if (!(await exists(packs))) {
    const hint = source.git ? 'run `standards packs sync`' : 'check the path'
    throw new ConfigError(`pack source ${source.id}: no packs/ in ${dir}; ${hint}`)
  }
  const manifestFile = join(dir, 'standards.yml')
  if (await Bun.file(manifestFile).exists()) {
    const manifest = parseWith(Manifest, Bun.YAML.parse(await Bun.file(manifestFile).text()) ?? {}, manifestFile)
    if (manifest.sdk > SDK_VERSION) {
      throw new ConfigError(`pack source ${source.id} needs SDK ${manifest.sdk}; this engine serves SDK ${SDK_VERSION}: update just-standards`)
    }
  }
  await linkEngine(dir)
  return packs
}

/** Points `<dir>/node_modules/just-standards` at this engine, so a source's checks import the SDK of the engine running them. */
async function linkEngine(dir: string) {
  const link = join(dir, 'node_modules', 'just-standards')
  if (await lstat(link).catch(() => undefined)) return
  await mkdir(join(dir, 'node_modules'), { recursive: true })
  await symlink(ENGINE_ROOT, link, 'dir')
}

/** Clones or updates every git source at its ref. Path sources are left alone: they are someone's checkout. */
export async function syncSources(root: string, sources: PackSource[]) {
  const done: { id: string; dir: string; ref: string }[] = []
  for (const source of sources.filter(s => s.git)) {
    const dir = sourceDir(root, source)
    if (!(await exists(join(dir, '.git')))) {
      await mkdir(join(root, '.state', 'pack-sources'), { recursive: true })
      // nothing is checked out until the commit is known: the checkout below is what is judged by it
      await git(root, 'clone', '--quiet', '--no-checkout', '--end-of-options', source.git as string, dir)
    } else {
      await git(dir, 'fetch', '--quiet', '--tags', 'origin')
    }
    const ref = source.ref ?? (await git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '')
    // no such branch on origin: `ref` is a tag or a commit. A refusal to run git at all is not that
    const commitOf = (name: string) => git(dir, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`)
    const branch = await commitOf(`origin/${ref}`).catch(error => {
      if (error instanceof ConfigError) return ''
      throw error
    })
    const commit = branch || (await commitOf(ref))
    await fetchLfs(dir, commit)
    await git(dir, 'checkout', '--quiet', '--detach', commit)
    done.push({ id: source.id, dir, ref: (await git(dir, 'rev-parse', '--short', 'HEAD')).trim() })
  }
  return done
}

async function git(cwd: string, ...args: string[]) {
  const ran = await run(['git', ...args], cwd)
  if (!ran.ok) throw new ConfigError(`git ${args.join(' ')}: ${ran.stderr}`)
  return ran.stdout.trim()
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  )
