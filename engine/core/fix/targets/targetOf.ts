import { RunError } from '../../shell/index.ts'
import type { Asset, Business, Workspace } from '../../workspace/index.ts'
import { handOverTarget } from './handOver.ts'
import { repoTarget } from './repo.ts'
import type { FixTarget } from './target.ts'

/** `handOver`: whoever started the run takes its change, in place of a pull request. */
export function targetOf(ws: Workspace, business: Business, asset: Asset, handOver?: Parameters<typeof handOverTarget>[2]): FixTarget {
  if (!asset.path) throw new RunError(`${business.id}/${asset.id} has no path: no local checkout`)
  if (!asset.repo) throw new RunError(`${business.id}/${asset.id} has no repo`)
  const inRepo = { ...asset, path: asset.path, repo: asset.repo }
  return handOver ? handOverTarget(ws, inRepo, handOver) : repoTarget(ws, inRepo)
}
