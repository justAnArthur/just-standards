import { RunError } from '../shell/index.ts'
import type { Asset, Business, Workspace } from '../workspace/index.ts'
import { repoTarget } from './repo.ts'
import type { FixTarget } from './target.ts'

export function targetOf(ws: Workspace, business: Business, asset: Asset): FixTarget {
  if (!asset.path) throw new RunError(`${business.id}/${asset.id} has no path: no local checkout`)
  if (!asset.repo) throw new RunError(`${business.id}/${asset.id} has no repo`)
  return repoTarget(ws, { ...asset, path: asset.path, repo: asset.repo })
}
