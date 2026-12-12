import { dirname } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome, trackedAbove } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { LOCKFILES, lockfilesOf, type Manifest, manifestsOf, readLockfile } from 'just-standards/sdk/lockfiles'

/** A version the registry serves: not a workspace link, a path, a git URL, a tarball or an alias to another package (a pnpm `catalog:` range is the registry's, set in pnpm-workspace.yaml). */
const REGISTRY = (spec: string) => !/^(workspace:|file:|link:|portal:|npm:|git|github:|https?:)|\//.test(spec.trim())

/** The registry packages a manifest asks to install: dependencies, devDependencies and optionalDependencies. */
const asked = (m: Manifest) =>
  Object.entries({ ...m.dependencies, ...m.devDependencies, ...m.optionalDependencies })
    .filter(([, spec]) => typeof spec === 'string' && REGISTRY(spec))
    .map(([name]) => name)

const folderOf = (path: string) => (dirname(path) === '.' ? '' : `${dirname(path)}/`)

/**
 * Every package.json that asks for registry packages installs from one committed lockfile of one package manager (its
 * own folder's, or the nearest above it, a monorepo's root one for an app), and that lockfile pins each package the
 * manifest beside it, or the app's own, asks for: a lockfile that misses one was not made from this package.json.
 */
export default async function lockfile(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const manifests = (await manifestsOf(co)).filter(m => asked(m).length > 0)
  if (manifests.length === 0) return { state: 'na', evidence: `${co.where} has no package.json that asks for registry packages` }

  const own = lockfilesOf(co.files)
  const up = own.length ? [] : await trackedAbove(co, LOCKFILES)
  const nearestUp = up[0]?.match(/^(?:\.\.\/)+/)?.[0]
  const all = [...own, ...up.filter(path => path.startsWith(nearestUp ?? '\0') && !path.slice(nearestUp!.length).startsWith('../'))]
  if (all.length === 0)
    return {
      state: 'fail',
      evidence: `${listed(
        manifests.map(m => m.path),
        3,
        ', ',
      )} ask for packages, but no lockfile is committed (nor above the app, up to the repo's root): every install resolves the ranges anew`,
    }

  const problems: string[] = []
  // one package manager per folder: two lockfiles beside each other disagree on what is installed
  const byFolder = new Map<string, string[]>()
  for (const path of all) byFolder.set(folderOf(path), [...(byFolder.get(folderOf(path)) ?? []), path])
  for (const [folder, files] of byFolder)
    if (files.length > 1)
      problems.push(`${folder || 'the root'} has lockfiles of ${files.length} package managers (${files.join(', ')}): installs differ by who runs them`)

  // each lockfile pins what the manifest beside it asks for, and (above an app) what the app's own manifest asks for
  for (const file of all) {
    const folder = folderOf(file)
    const beside = [...manifests.filter(m => folderOf(m.path) === folder)]
    const app = manifests.find(m => m.path === 'package.json')
    if (file.startsWith('../') && app) beside.push(app)
    if (beside.length === 0) continue
    const pinned = await readLockfile(co, file, [])
    if (typeof pinned === 'string') {
      problems.push(pinned)
      continue
    }
    const names = new Set(pinned.map(pkg => pkg.name))
    for (const m of beside) {
      const missing = asked(m).filter(name => !names.has(name))
      if (missing.length)
        problems.push(
          `${file} pins no version of ${listed(missing, 4, ', ')}, which ${m.path} asks for: it is not this package.json's lockfile, or is out of date`,
        )
    }
  }
  if (problems.length) return { state: 'fail', evidence: listed(problems, 4) }
  return {
    state: 'pass',
    evidence: `${listed(all, 3, ', ')} committed, one package manager per folder, pinning every package ${listed(
      manifests.map(m => m.path),
      3,
      ', ',
    )} ${manifests.length === 1 ? 'asks' : 'ask'} for`,
  }
}
