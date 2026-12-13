// A business's side pane, by its URL: a cell (`?cell=<asset>:<pack/item>`) with its history, recipe and fixes, a fix
// run (`?run=<id>`), or an item across the business's assets (`?item=<pack/item>`). The business page and the table
// of every business open the same panes.
import type { ReactNode } from 'react'
import { type adoptionOf, type assetsOf, defaultWorkerOf, type OwnedBusiness, recipeOf, teamOf } from '../../../../src/businesses/index.ts'
import { OFF_HERE } from '../../../../src/catalog/index.ts'
import type { Db } from '../../../../src/db/index.ts'
import { approvalsOf, fixPullRequest, fixRunsOf, fixRunView, fixTargets, mayApprove, repoOfAsset } from '../../../../src/fixes/index.ts'
import { github } from '../../../../src/github/index.ts'
import { failingSinceOf, type Grid, historyOf, NOT_APPLICABLE } from '../../../../src/results/index.ts'
import { answerFixAction, liftWaiverAction, mergeFixAction, runChecksAction, startFixAction, stopFixAction, waiveAction } from '../../actions.ts'
import { FixPane } from './fix-pane.tsx'
import { CellPane, ItemPane } from './panes.tsx'

export interface PaneInput {
  database: Db
  user: { id: string }
  business: OwnedBusiness
  assets: Awaited<ReturnType<typeof assetsOf>>
  standards: Awaited<ReturnType<typeof adoptionOf>>
  /** The business's grid, fix runs on its cells. */
  grid: Grid
  query: { cell?: string; item?: string; run?: string }
  /** An asset's id in the page's grid: its slug on the business's page, `<business>/<asset>` in the table of every business. */
  idOf?: (asset: string) => string
}

/** The pane the query opens, if it names something of the business. */
export async function businessPane({ database, user, business, assets, standards, grid, query, idOf = asset => asset }: PaneInput): Promise<ReactNode> {
  const slug = business.slug
  const { catalog } = standards
  // A cell's or an item's pane, by its URL: `?cell=<asset>:<pack/item>`, `?item=<pack/item>`.
  const lookup = (key: string) => {
    for (const { pack } of catalog) {
      const item = pack.entries.find(entry => entry.key === key)
      if (item) return { item, pack }
    }
    return undefined
  }
  let detail: ReactNode
  if (query.cell) {
    const at = query.cell.indexOf(':')
    const [assetSlug, key] = [query.cell.slice(0, at), query.cell.slice(at + 1)]
    const row = assets.find(asset => asset.slug === assetSlug)
    const found = lookup(key)
    const gridAsset = grid.business.assets.find(asset => asset.id === assetSlug)
    if (row && found && gridAsset) {
      const history = await historyOf(database, row.id, key, 50, { applicableOnly: true })
      const cell = grid.cells.find(c => c.asset === assetSlug && c.item === key) ?? {
        asset: assetSlug,
        item: key,
        title: found.item.title,
        state: 'unchecked' as const,
      }
      const since = await failingSinceOf(database, row.id, key)
      const [{ targets, none }, fixes, defaultRef] = await Promise.all([
        fixTargets(database, user.id, await repoOfAsset(database, row)),
        fixRunsOf(database, business.id, { asset: assetSlug, item: key }, 20),
        defaultWorkerOf(database, user.id, business.accountId),
      ])
      detail = (
        <CellPane
          slug={slug}
          cell={cell}
          item={found.item}
          pack={found.pack}
          asset={gridAsset}
          business={grid.business}
          // Not-applicable results aren't checks the pane's history can show; the cell says why it doesn't apply.
          history={history
            .filter(entry => entry.state !== 'na')
            .map(entry => ({
              business: slug,
              asset: assetSlug,
              item: key,
              item_version: entry.itemVersion,
              state: entry.state as Exclude<typeof entry.state, 'na'>,
              evidence: entry.evidence,
              checked_at: entry.checkedAt.toISOString(),
              ms: entry.ms,
            }))}
          {...(since ? { failingSince: since.toISOString() } : {})}
          {...(history[0] ? { runId: history[0].checkRunId } : {})}
          recipe={await recipeOf(database, business.accountId, key)}
          recheck={runChecksAction.bind(null, slug, [key], [assetSlug])}
          {...(row.ownerId
            ? { owner: (await teamOf(database, business.accountId)).members.find(m => m.userId === row.ownerId)?.name ?? 'A former member' }
            : {})}
          waive={waiveAction.bind(null, slug, row.id, key)}
          lift={liftWaiverAction.bind(null, slug, row.id, key)}
          {...(cell.waiver?.reason === OFF_HERE
            ? { waiveOff: 'Switched off in this asset’s standards: switch it back on there.' }
            : cell.waiver?.reason.startsWith(NOT_APPLICABLE)
              ? { waiveOff: 'The check found the item doesn’t apply here; nothing to waive.' }
              : cell.waiver && !cell.waiver.asset
                ? { waiveOff: 'Waived on every asset: lift it in the settings.' }
                : {})}
          fixTargets={targets.map(({ ref, name, worker }) => ({ ref, name, worker }))}
          {...(none ? { fixNone: none } : {})}
          {...(targets.find(t => t.ref === defaultRef) ? { defaultFix: targets.find(t => t.ref === defaultRef)!.name } : {})}
          fix={startFixAction.bind(null, slug, row.id, [key])}
          fixRuns={fixes.map(run => ({
            id: run.id,
            worker: run.worker,
            model: run.model,
            branch: run.branch,
            started_at: run.createdAt.toISOString(),
            ...(run.finishedAt ? { ms: run.finishedAt.getTime() - run.createdAt.getTime() } : {}),
            state: run.state === 'queued' ? 'running' : run.state,
            ...(run.pr ? { pr: run.pr } : {}),
            ...(run.costUsd !== undefined ? { cost_usd: run.costUsd } : {}),
            transcript: [],
          }))}
          now={Date.now()}
        />
      )
    }
  } else if (query.run) {
    const view = await fixRunView(database, business.id, query.run)
    const record = (view?.record ?? {}) as { pr?: { url: string }; outcome?: string }
    let pr: Awaited<ReturnType<typeof fixPullRequest>> | undefined
    let prError: string | undefined
    if (view && record.pr)
      pr = await fixPullRequest(database, github(), business.id, view.id).catch(error => {
        prError = error instanceof Error ? error.message : String(error)
        return undefined
      })
    const allowed = view ? await mayApprove(database, user.id, business.id, view.items, view.startedBy) : false
    // Why Merge here would be refused, said before anyone presses it.
    const mergeNote =
      record.outcome === 'proposal'
        ? 'A proposal: there is nothing to merge.'
        : record.outcome !== 'accepted'
          ? 'Only a change an independent review accepted merges from here; review it on the machine, or merge it on GitHub yourself.'
          : !allowed
            ? view?.startedBy === user.id
              ? 'You started this fix: another member allowed to approve it, or an owner, merges it.'
              : 'You may not approve fixes of these items: an owner can allow you in the team settings.'
            : 'Merging is your approval of this exact commit: the GitHub App merges it only while no commit was pushed after it.'
    const mergeable = record.outcome === 'accepted' && allowed
    if (view)
      detail = (
        <FixPane
          key={view.id}
          slug={slug}
          initial={{ ...view, mine: view.startedBy === user.id }}
          answer={answerFixAction.bind(null, slug, view.id)}
          stop={stopFixAction.bind(null, slug, view.id)}
          {...(pr ? { pr } : {})}
          {...(prError ? { prError } : {})}
          {...(mergeable ? { merge: mergeFixAction.bind(null, slug, view.id) } : {})}
          mergeNote={mergeNote}
          approvals={(await approvalsOf(database, view.id)).map(a => ({
            headSha: a.headSha,
            approvedBy: a.approvedBy,
            at: a.at.toISOString(),
            result: a.result,
          }))}
          {...(view.items.length === 1 ? { back: `?cell=${encodeURIComponent(`${idOf(view.asset)}:${view.items[0]}`)}` } : {})}
        />
      )
  } else if (query.item) {
    const found = lookup(query.item)
    if (found)
      detail = (
        <ItemPane
          item={found.item}
          pack={found.pack}
          business={grid.business}
          cells={grid.cells.filter(cell => cell.item === found.item.key)}
          recipe={await recipeOf(database, business.accountId, found.item.key)}
          now={Date.now()}
          {...(standards.grid.packs.some(pack => pack.id === found.pack.id) && !(found.item as { intrusive?: boolean }).intrusive
            ? { recheck: runChecksAction.bind(null, slug, [found.item.key], []) }
            : {})}
        />
      )
  }

  return detail
}
