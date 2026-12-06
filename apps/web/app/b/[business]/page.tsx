import { cookies } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { assetsOf, businessFor, CONTEXT_MAX, NotAllowed, packsOf, packsPicked } from '../../../src/businesses/index.ts'
import { builtinPacks } from '../../../src/catalog/index.ts'
import { failStale } from '../../../src/execution/index.ts'
import { gridOf } from '../../../src/results/index.ts'
import { STEP, TITLE } from '../../_ui/journey.tsx'
import { LinkButton } from '../../_ui/link-button.tsx'
import { plural, signedInPage } from '../../_ui/session.ts'
import { detailsCookie, setupProgress, setupStates } from '../../_ui/setup-state.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Step, Steps } from '../../_ui/steps.tsx'
import { Submit } from '../../_ui/submit.tsx'
import {
  addWebsiteAction,
  leaveDetailsAction,
  removeWebsiteAction,
  renameAction,
  runChecksAction,
  setContextAction,
  setPacksAction,
  setWebsiteUrlAction,
} from '../../actions.ts'
import { ContextForm, PackSourcesSoon, PacksForm, RenameForm, WebsitesForm } from './forms.tsx'
import { LiveGrid } from './live-grid.tsx'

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
  searchParams: Promise<{ change?: string; edit?: string }>
}) {
  const { user, database, businesses, nav } = await signedInPage()
  const { business: slug } = await params
  const query = await searchParams
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const [assets, adopted, picked] = await Promise.all([assetsOf(database, business.id), packsOf(database, business.id), packsPicked(database, business.id)])
  const grid = await gridOf(database, business, adopted)
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const sites = new Set(websites.map(asset => asset.url))
  const suggested = [...new Set(repos.flatMap(asset => (asset.url && !sites.has(asset.url) ? [asset.url] : [])))]
  const running = grid.run?.state === 'queued' || grid.run?.state === 'running'
  const choice = (await cookies()).get(detailsCookie(slug))?.value
  const states = setupStates({
    repos: repos.length,
    packsPicked: picked,
    details: choice === 'done' || choice === 'skipped' ? choice : undefined,
    ran: Boolean(grid.run),
  })
  const progress = setupProgress(states)
  const change: Change | undefined = query.change === 'standards' || query.change === 'details' ? query.change : undefined
  const here = `/b/${slug}`
  const account = businesses.find(row => row.slug === slug)?.account ?? slug
  const crumbs = [{ label: 'Businesses', href: '/dashboard' }, { label: business.name }]

  const packs = builtinPacks().map(pack => ({ id: pack.id, title: pack.title, description: pack.description, items: pack.entries.length }))
  const items = builtinPacks()
    .filter(pack => adopted.includes(pack.id))
    .reduce((sum, pack) => sum + pack.entries.length, 0)
  const forms = {
    packs: (submitLabel?: string) => <PacksForm packs={packs} adopted={adopted} action={setPacksAction.bind(null, slug)} submitLabel={submitLabel} />,
    websites: (
      <WebsitesForm
        sites={websites.map(site => ({
          id: site.id,
          url: site.url ?? '',
          name: site.name,
          save: setWebsiteUrlAction.bind(null, slug, site.id),
          remove: removeWebsiteAction.bind(null, slug, site.id),
        }))}
        suggested={suggested}
        add={addWebsiteAction.bind(null, slug)}
      />
    ),
    context: <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />,
  }
  const run = (
    <form action={runChecksAction.bind(null, slug)}>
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
      <Shell login={user.login} businesses={nav} crumbs={crumbs}>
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
            summary={`${plural(adopted.length, 'pack')} · ${items} items`}
            action={states.standards === 'done' && changeLink('standards')}
          >
            <p className="text-body text-muted-foreground">
              The built-in packs are on. Turn off what doesn't apply to {business.name}; a pack can come back any time.
            </p>
            {forms.packs(states.standards === 'done' ? 'Save standards' : 'Save and continue')}
            <PackSourcesSoon />
          </Step>
          <Step
            number={STEP.details}
            title={TITLE.details}
            state={states.details}
            open={change === 'details'}
            summary={[websites.length ? websites.map(site => site.name).join(', ') : 'No websites', business.contextMd ? 'context written' : 'no context'].join(
              ' · ',
            )}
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
              The websites checks visit, and a few lines about the business for the checks that judge content. Both can wait.
            </p>
            {forms.websites}
            {forms.context}
            <p className="text-caption text-muted-foreground">
              A preview's bypass secret, for protected preview deployments, comes with pack sources in the next release.
            </p>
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

  const editing = query.edit === '1'
  const pane = editing && (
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
          Websites and context
        </h3>
        {forms.websites}
        {forms.context}
      </section>
      <section aria-labelledby="pane-standards" className="flex flex-col gap-3">
        <h3 id="pane-standards" className="text-subtitle text-foreground">
          Standards
        </h3>
        {forms.packs()}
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
  )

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
      paneLabel={`Edit ${business.name}`}
      paneClose={here}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">{business.name}</h1>
          <p className="text-body text-muted-foreground">
            {plural(assets.length, 'asset')} · {plural(adopted.length, 'pack')} · {items} items
          </p>
        </header>
        <LiveGrid slug={slug} initial={grid} />
      </div>
    </Shell>
  )
}
