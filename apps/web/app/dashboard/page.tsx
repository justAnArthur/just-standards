import { eq } from 'drizzle-orm'
import type { ReactNode } from 'react'
import { adoptionOf, assetsOf, businessFor, recipeOf } from '../../src/businesses/index.ts'
import { schema } from '../../src/db/index.ts'
import { fixOverlay, overlayFixes } from '../../src/fixes/index.ts'
import { installUrl } from '../../src/github/index.ts'
import { gridOf, joinedAsset, splitAsset } from '../../src/results/index.ts'
import { AccountSteps, BusinessStepsAhead, STEP, TITLE } from '../_ui/journey.tsx'
import { LinkButton } from '../_ui/link-button.tsx'
import { signedInPage } from '../_ui/session.ts'
import { Shell } from '../_ui/shell.tsx'
import { Step, Steps } from '../_ui/steps.tsx'
import { businessPane } from '../b/[business]/detail.tsx'
import { ItemPane } from '../b/[business]/panes.tsx'
import { dashboardFor } from './data.ts'
import { DashboardTable } from './table.tsx'

export const dynamic = 'force-dynamic'

/**
 * Home: before any account, steps 1 and 2 of the setup; before any business, picking repos; after, one table of every
 * business the user sees, across their accounts. A cell (`?cell=<business>/<asset>:<pack/item>`), a fix run
 * (`?run=<id>`) or an item across them all (`?item=<pack/item>`) opens in the side pane.
 */
export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ cell?: string; item?: string; run?: string; account?: string; failing?: string }>
}) {
  const { user, database, businesses, accounts, nav } = await signedInPage()
  const query = await searchParams
  const install = installUrl()
  const crumbs = [{ label: 'Businesses' }]

  if (accounts.length === 0)
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs}>
        <Steps title={`Hi @${user.login}`} lead="Install the GitHub App on an account or organization, then pick the repos to check: each one is a business.">
          <AccountSteps login={user.login} accounts={[]} install={install} />
          <BusinessStepsAhead />
        </Steps>
      </Shell>
    )

  if (businesses.length === 0)
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs}>
        <Steps title={`Hi @${user.login}`} lead="Pick the repos to check: each one is a business, with its websites.">
          <AccountSteps login={user.login} accounts={accounts.map(account => `@${account.login}`)} install={install} />
          <Step number={STEP.repos} title={TITLE.repos} state="current">
            <div>
              <LinkButton href="/onboarding/repos" size="compact">
                Pick repos
              </LinkButton>
            </div>
          </Step>
          <BusinessStepsAhead from={STEP.standards} />
        </Steps>
      </Shell>
    )

  const dashboard = await dashboardFor(database, businesses)

  // The pane: a cell or a fix run of one business, or an item across every business.
  let pane: ReactNode
  const at = query.cell?.indexOf(':') ?? -1
  const cell = query.cell && at > 0 ? { ...splitAsset(query.cell.slice(0, at)), item: query.cell.slice(at + 1) } : undefined
  let paneBusiness = cell?.business
  if (!paneBusiness && query.run) {
    const [run] = await database.select({ businessId: schema.fixRun.businessId }).from(schema.fixRun).where(eq(schema.fixRun.id, query.run))
    paneBusiness = businesses.find(business => business.id === run?.businessId)?.slug
  }
  const visible = businesses.find(business => business.slug === paneBusiness)
  if (visible) {
    const business = await businessFor(database, user.id, visible.slug)
    const [assets, standards] = await Promise.all([assetsOf(database, business.id), adoptionOf(database, business.id)])
    const checked = await gridOf(database, business, standards.grid)
    const grid = { ...checked, cells: overlayFixes(checked.cells, await fixOverlay(database, business.id)) }
    pane = await businessPane({
      database,
      user,
      business,
      assets,
      standards,
      grid,
      query: cell?.asset ? { cell: `${cell.asset}:${cell.item}` } : { run: query.run },
      idOf: asset => joinedAsset(business.slug, asset),
    })
  } else if (query.item) {
    const found = dashboard.packs.flatMap(pack => pack.entries.map(item => ({ item, pack }))).find(({ item }) => item.key === query.item)
    // A built-in item's recipe, or a pack source's, from the account that has it.
    let recipe: string | undefined
    for (const accountId of found ? new Set(businesses.map(business => business.accountId)) : [])
      if (!recipe && found) recipe = await recipeOf(database, accountId, found.item.key)
    if (found)
      pane = (
        <ItemPane
          item={found.item}
          pack={found.pack}
          business={dashboard.business}
          cells={dashboard.cells.filter(row => row.item === found.item.key)}
          recipe={recipe}
          now={Date.now()}
        />
      )
  }
  const keep = new URLSearchParams(Object.entries({ account: query.account ?? '', failing: query.failing ?? '' }).filter(([, value]) => value))
  const paneClose = keep.size ? `/dashboard?${keep}` : '/dashboard'

  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={crumbs}
      trailing={
        install && (
          <LinkButton href={install} external variant="tertiary" size="compact" leadingIcon="plus">
            Add an account
          </LinkButton>
        )
      }
      pane={pane || undefined}
      paneLabel="Details"
      paneModal
      paneClose={paneClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">Businesses</h1>
          <p className="text-body text-muted-foreground">
            Every business you see, across your accounts: each one its repo and websites against the items of its standards.
          </p>
        </header>
        <DashboardTable
          initial={dashboard}
          accounts={accounts.map(account => ({ slug: account.slug, login: account.login }))}
          {...(query.cell ? { active: query.cell } : {})}
          {...(query.item ? { activeItem: query.item } : {})}
        />
      </div>
    </Shell>
  )
}
