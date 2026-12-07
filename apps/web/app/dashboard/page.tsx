import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import { desc, inArray } from 'drizzle-orm'
import Link from 'next/link'
import { schema } from '../../src/db/index.ts'
import { installUrl } from '../../src/github/index.ts'
import { AccountSteps, BusinessStepsAhead } from '../_ui/journey.tsx'
import { LinkButton } from '../_ui/link-button.tsx'
import { plural, signedInPage } from '../_ui/session.ts'
import { Shell } from '../_ui/shell.tsx'
import { Steps } from '../_ui/steps.tsx'

export const dynamic = 'force-dynamic'

type RunState = (typeof schema.checkRun.$inferSelect)['state']

const RUN_BADGE: Record<RunState | 'none', { label: string; color: 'amber' | 'blue' | 'green' | 'red' }> = {
  none: { label: 'Setting up', color: 'amber' },
  queued: { label: 'Checking', color: 'blue' },
  running: { label: 'Checking', color: 'blue' },
  done: { label: 'Checked', color: 'green' },
  failed: { label: 'Last run failed', color: 'red' },
}

/** Home: before any business, steps 1 and 2 of the setup; after, the businesses with where each one stands. */
export default async function Dashboard() {
  const { user, database, businesses, nav } = await signedInPage()
  const install = installUrl()
  const crumbs = [{ label: 'Businesses' }]

  if (businesses.length === 0)
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs}>
        <Steps title={`Hi @${user.login}`} lead="Install the GitHub App on an account or organization to make your first business.">
          <AccountSteps login={user.login} accounts={[]} install={install} />
          <BusinessStepsAhead />
        </Steps>
      </Shell>
    )

  const runs = await database
    .select({ businessId: schema.checkRun.businessId, state: schema.checkRun.state, at: schema.checkRun.createdAt })
    .from(schema.checkRun)
    .where(
      inArray(
        schema.checkRun.businessId,
        businesses.map(business => business.id),
      ),
    )
    .orderBy(desc(schema.checkRun.createdAt))
  const latest = new Map<string, (typeof runs)[number]>()
  for (const run of runs) if (!latest.has(run.businessId)) latest.set(run.businessId, run)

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
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-foreground">Businesses</h1>
          <p className="text-body text-muted-foreground">One for each account or organization the GitHub App is installed on.</p>
        </header>
        <ul aria-label="Businesses" className="m-0 flex list-none flex-col gap-3 p-0">
          {businesses.map(business => {
            const run = latest.get(business.id)
            const badge = RUN_BADGE[run?.state ?? 'none']
            return (
              <li key={business.id}>
                <Link
                  href={`/b/${business.slug}`}
                  className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-subtitle text-foreground">{business.name}</span>
                    <span className="truncate text-caption text-muted-foreground group-hover:text-foreground">
                      @{business.account} · {plural(business.assets, 'asset')}
                    </span>
                  </span>
                  <Badge variant="dot" color={badge.color} size="compact">
                    {badge.label}
                  </Badge>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </Shell>
  )
}
