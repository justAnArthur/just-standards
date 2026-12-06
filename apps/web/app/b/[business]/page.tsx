import type { ReactNode } from 'react'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { adoptionOf, assetsOf, businessFor, CONTEXT_MAX, NotAllowed, packsPicked, recipeOf, sourcesOf } from '../../../src/businesses/index.ts'
import type { CliPack } from '../../../src/grid/index.ts'
import { checkRunsOf, failStale } from '../../../src/execution/index.ts'
import { failingSinceOf, gridOf, historyOf } from '../../../src/results/index.ts'
import { STEP, TITLE } from '../../_ui/journey.tsx'
import { LinkButton } from '../../_ui/link-button.tsx'
import { plural, signedInPage } from '../../_ui/session.ts'
import { detailsCookie, setupProgress, setupStates } from '../../_ui/setup-state.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Step, Steps } from '../../_ui/steps.tsx'
import { Submit } from '../../_ui/submit.tsx'
import {
  addPackSourceAction,
  addWebsiteAction,
  leaveDetailsAction,
  refreshPackSourceAction,
  removePackSourceAction,
  removeWebsiteAction,
  renameAction,
  runChecksAction,
  setAssetStandardsAction,
  setContextAction,
  setPacksAction,
  setSourceTrustedAction,
  setWebsiteUrlAction,
} from '../../actions.ts'
import { AddWebsite, ContextForm, RenameForm, WebsiteRow } from './forms.tsx'
import { AssetStandards, DefaultsForm, SourcesPanel } from './standards.tsx'
import { groupsFor, packGroups } from './standards-view.ts'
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
  searchParams: Promise<{ change?: string; edit?: string; cell?: string; item?: string }>
}) {
  const { user, database, businesses, nav } = await signedInPage()
  const { business: slug } = await params
  const query = await searchParams
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const [assets, picked, sources, standards] = await Promise.all([
    assetsOf(database, business.id),
    packsPicked(database, business.id),
    sourcesOf(database, business.id),
    adoptionOf(database, business.id),
  ])
  const { catalog, defaults: adopted, overrides } = standards
  const grid = await gridOf(database, business, standards.grid)
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const sites = new Set(websites.map(asset => asset.url))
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

  const groups = packGroups(catalog)
  const items = catalog.filter(({ pack }) => adopted.includes(pack.id)).reduce((sum, { pack }) => sum + pack.entries.length, 0)
  const builtin = catalog.filter(entry => !entry.source)
  const switchesBy = new Map<string, Record<string, boolean>>()
  for (const row of overrides) switchesBy.set(row.assetId, { ...switchesBy.get(row.assetId), [row.key]: row.on })
  const cellsBy = new Map<string, Record<string, string>>()
  for (const cell of grid.cells)
    if (cell.state !== 'unchecked' && cell.state !== 'waived') cellsBy.set(cell.asset, { ...cellsBy.get(cell.asset), [cell.item]: cell.state })
  const changedAssets = new Set(overrides.map(row => row.assetId)).size

  const standardsFor = (asset: (typeof assets)[number]) => (
    <AssetStandards
      name={asset.name}
      groups={groupsFor(groups, asset.kind)}
      defaults={adopted}
      overrides={switchesBy.get(asset.id) ?? {}}
      cells={cellsBy.get(asset.slug) ?? {}}
      action={setAssetStandardsAction.bind(null, slug, asset.id)}
    />
  )
  const siteRow = (site: (typeof assets)[number]) => (
    <li key={site.id} className="flex flex-col gap-2">
      <WebsiteRow
        site={{
          id: site.id,
          url: site.url ?? '',
          name: site.name,
          save: setWebsiteUrlAction.bind(null, slug, site.id),
          remove: removeWebsiteAction.bind(null, slug, site.id),
        }}
      />
      {standardsFor(site)}
    </li>
  )
  const orphans = websites.filter(site => !repos.some(repo => repo.id === site.parentId))
  const forms = {
    standards: (submitLabel?: string) => (
      <div className="flex flex-col gap-4">
        <SourcesPanel
          builtin={{ packs: builtin.length, items: builtin.reduce((sum, { pack }) => sum + pack.entries.length, 0) }}
          sources={sources.map(source => ({
            id: source.id,
            repo: source.repo,
            sha: source.sha,
            private: source.private,
            trusted: source.trusted,
            packs: (source.packs as CliPack[]).length,
            items: (source.packs as CliPack[]).reduce((sum, pack) => sum + pack.items.length, 0),
            readAt: source.readAt.toISOString(),
            refresh: refreshPackSourceAction.bind(null, slug, source.id),
            remove: removePackSourceAction.bind(null, slug, source.id),
            trust: setSourceTrustedAction.bind(null, slug, source.id),
          }))}
          add={addPackSourceAction.bind(null, slug)}
        />
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-body weight-medium text-foreground">The business’s packs</h3>
          <p className="m-0 text-caption text-muted-foreground">Every asset follows these; switch a pack or an item for one asset in the next step.</p>
        </div>
        <DefaultsForm groups={groups} defaults={adopted} action={setPacksAction.bind(null, slug)} submitLabel={submitLabel} />
      </div>
    ),
    assets: (
      <div className="flex flex-col gap-4">
        {repos.map(repo => {
          const homepage = repo.url && !sites.has(repo.url) ? [repo.url] : []
          const own = websites.filter(site => site.parentId === repo.id)
          return (
            <section key={repo.id} aria-label={repo.name} className="flex flex-col gap-3 rounded-xl border border-border p-3">
              <header className="flex flex-wrap items-baseline gap-2">
                <h3 className="m-0 text-subtitle text-foreground">{repo.name}</h3>
                <span className="text-caption text-muted-foreground">{repo.repo}</span>
              </header>
              {standardsFor(repo)}
              <div className="flex flex-col gap-2 border-border border-l-2 pl-3">
                <h4 className="m-0 text-caption weight-medium text-muted-foreground">Websites of {repo.name}</h4>
                {own.length > 0 && (
                  <ul aria-label={`Websites of ${repo.name}`} className="m-0 flex list-none flex-col gap-3 p-0">
                    {own.map(siteRow)}
                  </ul>
                )}
                <AddWebsite
                  add={addWebsiteAction.bind(null, slug, repo.id)}
                  suggested={homepage}
                  label={own.length ? `Another website of ${repo.name}` : `Website of ${repo.name}`}
                />
              </div>
            </section>
          )
        })}
        {orphans.length > 0 && (
          <section aria-label="Other websites" className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <h3 className="m-0 text-subtitle text-foreground">Other websites</h3>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">{orphans.map(siteRow)}</ul>
          </section>
        )}
      </div>
    ),
    context: <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />,
  }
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
      const history = await historyOf(database, row.id, key)
      const cell = grid.cells.find(c => c.asset === assetSlug && c.item === key) ?? {
        asset: assetSlug,
        item: key,
        title: found.item.title,
        state: 'unchecked' as const,
      }
      const since = await failingSinceOf(database, row.id, key)
      detail = (
        <CellPane
          slug={slug}
          cell={cell}
          item={found.item}
          pack={found.pack}
          asset={gridAsset}
          business={grid.business}
          history={history.map(entry => ({
            business: slug,
            asset: assetSlug,
            item: key,
            item_version: entry.itemVersion,
            state: entry.state,
            evidence: entry.evidence,
            checked_at: entry.checkedAt.toISOString(),
            ms: entry.ms,
          }))}
          {...(since ? { failingSince: since.toISOString() } : {})}
          {...(history[0] ? { runId: history[0].checkRunId } : {})}
          recipe={await recipeOf(database, business.id, key)}
          recheck={runChecksAction.bind(null, slug, [key])}
          now={Date.now()}
        />
      )
    }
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
          <Step number={STEP.machine} title={TITLE.machine} state="later" summary="Fix runs on your own machine come in a later release." />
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

  const editing = query.edit === '1' && !detail
  const pane =
    detail ??
    (editing && (
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
        <header className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-title text-foreground">Edit {business.name}</h2>
          <LinkButton href={here} variant="ghost" size="compact">
            Close
          </LinkButton>
        </header>
        <RenameForm name={business.name} action={renameAction.bind(null, slug)} />
        <section aria-labelledby="pane-websites" className="flex flex-col gap-3">
          <h3 id="pane-websites" className="text-subtitle text-foreground">
            Assets and context
          </h3>
          {forms.assets}
          {forms.context}
        </section>
        <section aria-labelledby="pane-standards" className="flex flex-col gap-3">
          <h3 id="pane-standards" className="text-subtitle text-foreground">
            Standards
          </h3>
          {forms.standards()}
        </section>
        <section aria-labelledby="pane-repos" className="flex flex-col gap-2">
          <h3 id="pane-repos" className="text-subtitle text-foreground">
            Repos
          </h3>
          <p className="text-caption text-muted-foreground">
            {plural(repos.length, 'repo')} from @{account}.{' '}
            <Link href={`/onboarding/repos#${slug}`} className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
              Pick repos
            </Link>
          </p>
        </section>
      </div>
    ))

  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={crumbs}
      trailing={
        <span className="flex items-center gap-2">
          {!editing && (
            <LinkButton href={`${here}?edit=1`} variant="ghost" size="compact" leadingIcon="pencil">
              Edit
            </LinkButton>
          )}
          {run}
        </span>
      }
      pane={pane || undefined}
      paneLabel={detail ? 'Details' : `Edit ${business.name}`}
      paneModal={Boolean(detail)}
      paneClose={paneClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">{business.name}</h1>
          <p className="text-body text-muted-foreground">
            {plural(assets.length, 'asset')} · {plural(standards.grid.packs.length, 'pack')} ·{' '}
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
