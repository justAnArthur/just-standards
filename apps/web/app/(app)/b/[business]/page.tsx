import { cookies, headers } from 'next/headers'
import Link from 'next/link'
import { githubToken } from '../../../../src/auth/index.ts'
import { adoptionOf, assetsOf, packsPicked, sourcesOf, trustableSources } from '../../../../src/businesses/index.ts'
import { checkRunsOf, failStale } from '../../../../src/execution/index.ts'
import { fixOverlay, overlayFixes } from '../../../../src/fixes/index.ts'
import { github } from '../../../../src/github/index.ts'
import { machinesOf } from '../../../../src/machines/index.ts'
import { gridOf } from '../../../../src/results/index.ts'
import { STEP, TITLE } from '../../_ui/journey.tsx'
import { LinkButton } from '../../_ui/link-button.tsx'
import { plural, signedInPage } from '../../_ui/session.ts'
import { detailsCookie, setupProgress, setupStates } from '../../_ui/setup-state.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Step, Steps } from '../../_ui/steps.tsx'
import { Submit } from '../../_ui/submit.tsx'
import { leaveDetailsAction, runChecksAction } from '../../actions.ts'
import { accountForms, businessForms } from './business-forms.tsx'
import { businessPane } from './detail.tsx'
import { LiveGrid } from './live-grid.tsx'
import { loadBusiness } from './load.ts'
import { RunsList } from './runs-list.tsx'
import { BusinessTabs } from './tabs.tsx'

export const dynamic = 'force-dynamic'

/** A done setup step opened again to change it. */
type Change = 'standards' | 'details'

/**
 * A business: one project, its repo and websites. Until its first run, its setup: steps 3 to 7, each done, current
 * or still to do. After, its grid, the run's progress over it, and its runs.
 */
export default async function BusinessPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string }>
  searchParams: Promise<{ change?: string; cell?: string; item?: string; run?: string }>
}) {
  const { user, database, nav } = await signedInPage()
  const { business: slug } = await params
  const query = await searchParams
  const business = await loadBusiness(database, user.id, slug)
  await failStale(database, business.id)
  const machines = await machinesOf(database, user.id)
  const [assets, accountPicked, standards] = await Promise.all([
    assetsOf(database, business.id),
    packsPicked(database, business.accountId),
    adoptionOf(database, business.id),
  ])
  const { defaults: followed } = standards
  const checked = await gridOf(database, business, standards.grid)
  // Fix runs under way, and the PRs they opened, on their cells.
  const grid = { ...checked, cells: overlayFixes(checked.cells, await fixOverlay(database, business.id)) }
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const running = grid.run?.state === 'queued' || grid.run?.state === 'running'
  const choice = (await cookies()).get(detailsCookie(business.id))?.value
  const states = setupStates({
    repos: assets.length,
    packsPicked: accountPicked || standards.switches.length > 0,
    details: choice === 'done' || choice === 'skipped' ? choice : undefined,
    ran: Boolean(grid.run),
  })
  const progress = setupProgress(states)
  const change: Change | undefined = query.change === 'standards' || query.change === 'details' ? query.change : undefined
  const here = `/b/${slug}`
  // Closing a pane keeps the setup step open that was being changed.
  const paneClose = query.change ? `${here}?change=${query.change}` : here
  const { account } = business
  const crumbs = [{ label: 'Businesses', href: '/dashboard' }, { label: business.name }]

  const { forms, items, changedAssets } = businessForms({ slug, business, assets, standards, grid })
  const detail = await businessPane({ database, user, business, assets, standards, grid, query })

  const run = (
    <form action={runChecksAction.bind(null, slug, [])}>
      <Submit size="compact" variant={states.run === 'done' ? 'tertiary' : 'primary'} disabled={running || assets.length === 0}>
        {running ? 'Checking…' : 'Run checks'}
      </Submit>
    </form>
  )
  const of = [repos.map(repo => repo.repo ?? repo.name).join(', ') || 'No repo', plural(websites.length, 'website')].join(' · ')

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
    // The account's first business picks the packs every business of it follows; a later one starts from them.
    const sources = accountPicked ? [] : await sourcesOf(database, business.accountId)
    const trustable = accountPicked ? new Set<string>() : await trustableSources(github(), business.role, sources, async () => githubToken(await headers()))
    const accountStandards = accountForms({ account: account.slug, sources, catalog: standards.catalog, packs: standards.accountPacks, trustable })
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs} pane={detail} paneLabel="Details" paneClose={paneClose} paneModal>
        <Steps
          title={`Set up ${business.name}`}
          lead={`${progress.done} of ${progress.of} steps done. Next, the grid: its repo and websites against every item of its standards.`}
        >
          <Step number={STEP.signIn} title={TITLE.signIn} state="done" summary={`Signed in as @${user.login}`} />
          <Step number={STEP.install} title={TITLE.install} state="done" summary={`Installed on @${account.login}`} />
          <Step
            number={STEP.repos}
            title={TITLE.repos}
            state={states.repos}
            summary={`${business.name}: ${of}`}
            action={
              <LinkButton href={`/onboarding/repos#${account.slug}`} variant="ghost" size="compact">
                Repos
              </LinkButton>
            }
          />
          <Step
            number={STEP.standards}
            title={TITLE.standards}
            state={states.standards}
            open={change === 'standards'}
            summary={`${plural(followed.length, 'pack')} · ${items} items${standards.switches.length ? ' · its own pick' : ` · @${account.login}’s packs`}`}
            action={states.standards === 'done' && changeLink('standards')}
          >
            {accountPicked ? (
              forms.packs(states.standards === 'done' ? 'Save standards' : 'Save and continue')
            ) : (
              <>
                <p className="text-body text-muted-foreground">
                  The packs every business of @{account.login} follows: the built-in ones are on. Add your own registry of standards as a pack source, and turn
                  off what doesn’t apply. One business can switch packs of its own later.
                </p>
                {accountStandards.sources}
                {accountStandards.packs(states.standards === 'done' ? 'Save standards' : 'Save and continue')}
              </>
            )}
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
              The business’s websites, and the standards each asset follows: the business’s packs unless you switch a pack or an item here. Then a few lines
              about the business. All of it can wait.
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
              {plural(assets.length, 'asset')} against {plural(followed.length, 'pack')}: {plural(grid.cells.length, 'check')}. They run in a fresh Vercel
              Sandbox, not on your machine; the grid fills as they finish.
            </p>
            <div>{run}</div>
          </Step>
        </Steps>
      </Shell>
    )
  }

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
      pane={detail || undefined}
      paneLabel="Details"
      paneModal
      paneClose={paneClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">{business.name}</h1>
          <p className="text-body text-muted-foreground">
            <Link
              href={`/dashboard?account=${encodeURIComponent(account.slug)}`}
              className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
            >
              @{account.login}
            </Link>{' '}
            · {plural(repos.length, 'repo')} · {plural(websites.length, 'website')} · {plural(standards.grid.packs.length, 'pack')} ·{' '}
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
