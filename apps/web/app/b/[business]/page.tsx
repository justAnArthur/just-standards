import type { ReactNode } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { githubToken } from '../../../src/auth/index.ts'
import {
  adoptionOf,
  assetsOf,
  businessFor,
  defaultWorkerOf,
  NotAllowed,
  packsPicked,
  recipeOf,
  sourcesOf,
  teamOf,
  trustableSources,
} from '../../../src/businesses/index.ts'
import { approvalsOf, fixOverlay, fixPullRequest, fixRunsOf, fixRunView, fixTargets, mayApprove, overlayFixes, repoOfAsset } from '../../../src/fixes/index.ts'
import { github } from '../../../src/github/index.ts'
import { OFF_HERE } from '../../../src/catalog/index.ts'
import { checkRunsOf, failStale } from '../../../src/execution/index.ts'
import { machinesOf } from '../../../src/machines/index.ts'
import { failingSinceOf, gridOf, historyOf, NOT_APPLICABLE } from '../../../src/results/index.ts'
import { STEP, TITLE } from '../../_ui/journey.tsx'
import { LinkButton } from '../../_ui/link-button.tsx'
import { plural, signedInPage } from '../../_ui/session.ts'
import { detailsCookie, setupProgress, setupStates } from '../../_ui/setup-state.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Step, Steps } from '../../_ui/steps.tsx'
import { Submit } from '../../_ui/submit.tsx'
import {
  answerFixAction,
  leaveDetailsAction,
  mergeFixAction,
  liftWaiverAction,
  runChecksAction,
  startFixAction,
  stopFixAction,
  waiveAction,
} from '../../actions.ts'
import { FixPane } from './fix-pane.tsx'
import { businessForms } from './business-forms.tsx'
import { LiveGrid } from './live-grid.tsx'
import { CellPane, ItemPane } from './panes.tsx'
import { RunsList } from './runs-list.tsx'
import { BusinessTabs } from './tabs.tsx'

export const dynamic = 'force-dynamic'

/** A done setup step opened again to change it. */
type Change = 'standards' | 'details'

/**
 * A business. Until its first run, its setup: steps 3 to 7, each done, current or still to do. After, its grid, the
 * run's progress over it, and its name, standards, websites and context in the Edit pane.
 */
export default async function BusinessPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string }>
  searchParams: Promise<{ change?: string; cell?: string; item?: string; run?: string }>
}) {
  const { user, database, businesses, nav } = await signedInPage()
  const { business: slug } = await params
  const query = await searchParams
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const machines = await machinesOf(database, user.id)
  const [assets, picked, sources, standards] = await Promise.all([
    assetsOf(database, business.id),
    packsPicked(database, business.id),
    sourcesOf(database, business.id),
    adoptionOf(database, business.id),
  ])
  const { catalog, defaults: adopted } = standards
  const checked = await gridOf(database, business, standards.grid)
  // Fix runs under way, and the PRs they opened, on their cells.
  const grid = { ...checked, cells: overlayFixes(checked.cells, await fixOverlay(database, business.id)) }
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const running = grid.run?.state === 'queued' || grid.run?.state === 'running'
  const choice = (await cookies()).get(detailsCookie(business.id))?.value
  const states = setupStates({
    repos: repos.length,
    packsPicked: picked,
    details: choice === 'done' || choice === 'skipped' ? choice : undefined,
    ran: Boolean(grid.run),
  })
  const progress = setupProgress(states)
  const change: Change | undefined = query.change === 'standards' || query.change === 'details' ? query.change : undefined
  const here = `/b/${slug}`
  // Closing a pane keeps the setup step open that was being changed.
  const paneClose = query.change ? `${here}?change=${query.change}` : here
  const account = businesses.find(row => row.slug === slug)?.account ?? slug
  const crumbs = [{ label: 'Businesses', href: '/dashboard' }, { label: business.name }]

  const trustable = await trustableSources(github(), business.role, sources, async () => githubToken(await headers()))
  const { forms, items, changedAssets } = businessForms({ slug, business, assets, sources, standards, grid, trustable })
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
        defaultWorkerOf(database, user.id, business.id),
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
          recipe={await recipeOf(database, business.id, key)}
          recheck={runChecksAction.bind(null, slug, [key], [assetSlug])}
          {...(row.ownerId ? { owner: (await teamOf(database, business.id)).members.find(m => m.userId === row.ownerId)?.name ?? 'A former member' } : {})}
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
          {...(view.items.length === 1 ? { back: `?cell=${encodeURIComponent(`${view.asset}:${view.items[0]}`)}` } : {})}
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
          recipe={await recipeOf(database, business.id, found.item.key)}
          now={Date.now()}
          {...(standards.grid.packs.some(pack => pack.id === found.pack.id) && !(found.item as { intrusive?: boolean }).intrusive
            ? { recheck: runChecksAction.bind(null, slug, [found.item.key], []) }
            : {})}
        />
      )
  }

  const run = (
    <form action={runChecksAction.bind(null, slug, [])}>
      <Submit size="compact" variant={states.run === 'done' ? 'tertiary' : 'primary'} disabled={running || assets.length === 0}>
        {running ? 'Checking…' : 'Run checks'}
      </Submit>
    </form>
  )

  if (states.run !== 'done') {
    const changeLink = (step: Change) =>
      change === step ? (
        <LinkButton href={here} variant="ghost" size="compact">
          Done
        </LinkButton>
      ) : (
        <LinkButton href={`${here}?change=${step}`} variant="ghost" size="compact">
          Change
        </LinkButton>
      )
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs} pane={detail} paneLabel="Details" paneClose={paneClose} paneModal>
        <Steps
          title={`Set up ${business.name}`}
          lead={`${progress.done} of ${progress.of} steps done. Next, the grid: every asset against every item of its standards.`}
        >
          <Step number={STEP.signIn} title={TITLE.signIn} state="done" summary={`Signed in as @${user.login}`} />
          <Step number={STEP.install} title={TITLE.install} state="done" summary={`Installed on @${account}`} />
          <Step
            number={STEP.repos}
            title={TITLE.repos}
            state={states.repos}
            summary={`${business.name} · ${plural(repos.length, 'repo')}: ${repos.map(repo => repo.name).join(', ')}`}
            action={
              states.repos === 'done' && (
                <LinkButton href={`/onboarding/repos#${slug}`} variant="ghost" size="compact">
                  Change
                </LinkButton>
              )
            }
          >
            <p className="text-body text-muted-foreground">This business has no repos yet. Pick at least one; its websites come after.</p>
            <div>
              <LinkButton href={`/onboarding/repos#${slug}`} size="compact">
                Pick repos
              </LinkButton>
            </div>
          </Step>
          <Step
            number={STEP.standards}
            title={TITLE.standards}
            state={states.standards}
            open={change === 'standards'}
            summary={`${plural(adopted.length, 'pack')} · ${items} items${sources.length ? ` · ${plural(sources.length, 'pack source')}` : ''}`}
            action={states.standards === 'done' && changeLink('standards')}
          >
            <p className="text-body text-muted-foreground">
              The built-in packs are on. Add your own registry of standards as a pack source, and turn off what doesn't apply to {business.name}.
            </p>
            {forms.standards(states.standards === 'done' ? 'Save standards' : 'Save and continue')}
          </Step>
          <Step
            number={STEP.details}
            title={TITLE.details}
            state={states.details}
            open={change === 'details'}
            summary={[
              websites.length ? websites.map(site => site.name).join(', ') : 'No websites',
              changedAssets ? `${plural(changedAssets, 'asset')} with standards of its own` : 'every asset on the business’s packs',
              business.contextMd ? 'context written' : 'no context',
            ].join(' · ')}
            action={
              states.details === 'current' ? (
                <form action={leaveDetailsAction.bind(null, slug, 'skipped')}>
                  <Submit variant="ghost" size="compact">
                    Skip
                  </Submit>
                </form>
              ) : states.details === 'skipped' ? (
                <LinkButton href={`${here}?change=details`} variant="ghost" size="compact">
                  Set up
                </LinkButton>
              ) : (
                states.details === 'done' && changeLink('details')
              )
            }
          >
            <p className="text-body text-muted-foreground">
              Each repo’s websites, and the standards each asset follows: the business’s packs unless you switch a pack or an item here. Then a few lines about
              the business. All of it can wait.
            </p>
            {forms.assets}
            {forms.context}
            <p className="text-caption text-muted-foreground">A preview's bypass secret, for protected preview deployments, comes in a later release.</p>
            {states.details !== 'done' && (
              <form action={leaveDetailsAction.bind(null, slug, 'done')} className="flex justify-end">
                <Submit size="compact">Continue</Submit>
              </form>
            )}
          </Step>
          <Step
            number={STEP.machine}
            title={TITLE.machine}
            state={machines.length ? 'done' : 'later'}
            summary={
              machines.length
                ? machines.map(m => `${m.name} (${m.online ? 'online' : 'offline'})`).join(', ')
                : 'Optional: fixes run on your own computer, with your Claude Code. You can do it any time.'
            }
            action={
              <LinkButton href={machines.length ? '/machines' : '/machines#connect'} variant="ghost" size="compact">
                {machines.length ? 'Machines' : 'Connect'}
              </LinkButton>
            }
          />
          <Step number={STEP.run} title={TITLE.run} state={states.run}>
            <p className="text-body text-muted-foreground">
              {plural(assets.length, 'asset')} against {plural(adopted.length, 'pack')}: {plural(grid.cells.length, 'check')}. They run in a fresh Vercel
              Sandbox, not on your machine; the grid fills as they finish.
            </p>
            <div>{run}</div>
          </Step>
        </Steps>
      </Shell>
    )
  }

  const pane = detail

  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={crumbs}
      trailing={
        <span className="flex items-center gap-2">
          <LinkButton href={`${here}/settings`} variant="ghost" size="compact" leadingIcon="settings">
            Settings
          </LinkButton>
          {run}
        </span>
      }
      pane={pane || undefined}
      paneLabel="Details"
      paneModal
      paneClose={paneClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">{business.name}</h1>
          <p className="text-body text-muted-foreground">
            {plural(repos.length, 'repo')} · {plural(websites.length, 'website')} · {plural(standards.grid.packs.length, 'pack')} ·{' '}
            {plural(grid.cells.filter(cell => cell.state !== 'waived').length, 'check')}
          </p>
        </header>
        <BusinessTabs slug={slug} current="grid" />
        <LiveGrid slug={slug} initial={grid} active={query.cell} />
        <RunsList slug={slug} runs={await checkRunsOf(database, business.id, 10)} />
      </div>
    </Shell>
  )
}
