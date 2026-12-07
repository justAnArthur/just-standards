import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Sparkline from '@justanarthur/modo-ui/components/data-display/sparkline'
import { TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow, Table } from '@justanarthur/modo-ui/components/data-display/table'
import EmptyState from '@justanarthur/modo-ui/components/feedback/empty-state'
import Meter from '@justanarthur/modo-ui/components/feedback/meter'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { adoptionOf, businessFor, NotAllowed } from '../../../../src/businesses/index.ts'
import { failStale } from '../../../../src/execution/index.ts'
import { daysBetween, failingLongest, flips, gridOf, latestOf, passRateByRun, trendsByAsset } from '../../../../src/results/index.ts'
import { LinkButton } from '../../../_ui/link-button.tsx'
import { plural, signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import { when } from '../run-facts.ts'
import { BusinessTabs } from '../tabs.tsx'
import { changeText, failingFor, percent, trendLabel } from './facts.ts'

export const dynamic = 'force-dynamic'

/** Regressions and fixes this far back. */
const WINDOW_DAYS = 14

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-border border-t pt-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 text-title text-foreground">
          {title}
        </h2>
        {lead && <p className="m-0 text-body text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </section>
  )
}

const rowLink =
  'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset'

/**
 * A business's results over time: its pass rate run by run (the runs that checked every item), per asset, the cells
 * failing longest and what regressed or got fixed lately. A cell opens in its pane on the grid.
 */
export default async function HistoryPage({ params }: { params: Promise<{ business: string }> }) {
  const { user, database, nav } = await signedInPage()
  const { business: slug } = await params
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const standards = await adoptionOf(database, business.id)
  const waivers = standards.engine.waivers
  const [grid, series, assets, failingAll, changesAll] = await Promise.all([
    gridOf(database, business, standards.grid),
    passRateByRun(database, business.id),
    trendsByAsset(database, business.id),
    failingLongest(database, business.id, waivers, 100),
    flips(database, business.id, waivers, WINDOW_DAYS),
  ])
  // Only the cells the grid shows: an item no longer followed keeps its old cell, but isn't on the page.
  const shown = new Set(grid.cells.filter(cell => cell.state !== 'waived').map(cell => `${cell.asset}:${cell.item}`))
  const failing = failingAll.filter(row => shown.has(`${row.assetSlug}:${row.item}`)).slice(0, 20)
  const changes = changesAll.filter(row => shown.has(`${row.assetSlug}:${row.item}`))
  const titles = new Map(standards.catalog.flatMap(({ pack }) => pack.entries.map(item => [item.key, item.title] as const)))
  const titleOf = (key: string) => titles.get(key) ?? key
  const cellHref = (asset: string, item: string) => `/b/${slug}?cell=${encodeURIComponent(`${asset}:${item}`)}`
  const latest = latestOf(series)
  const last = series.at(-1)
  const now = new Date()

  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[{ label: 'Businesses', href: '/dashboard' }, { label: business.name, href: `/b/${slug}` }, { label: 'History' }]}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <h1 className="m-0 text-display text-foreground">{business.name}</h1>
        <BusinessTabs slug={slug} current="history" />
        {!latest || !last ? (
          <EmptyState
            title="No history yet"
            description="The history starts with the first run that checks every item: its pass rate, then how it moves run by run."
            actions={
              <LinkButton href={`/b/${slug}`} size="compact">
                Open the grid
              </LinkButton>
            }
          />
        ) : (
          <div className="flex w-full max-w-4xl flex-col gap-6">
            <Section id="pass-rate" title="Pass rate" lead={`Runs that checked every item, the last ${plural(series.length, 'run')}.`}>
              <div className="flex flex-col gap-2">
                <p className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-display tabular-nums text-foreground">{percent(latest.rate)}</span>
                  <span className="text-body text-muted-foreground" data-testid="pass-rate-change">
                    {changeText(latest.change)}
                  </span>
                </p>
                <Meter
                  value={latest.rate}
                  label={`Latest run, ${when(last.at)}`}
                  detail={`${last.pass} of ${last.pass + last.fail + last.error} pass`}
                  tone="default"
                  className="max-w-md"
                />
                <p className="m-0 text-caption text-muted-foreground">
                  {last.fail} fail · {last.error} error
                </p>
              </div>
              {series.length > 1 ? (
                <figure className="m-0 flex flex-col gap-1">
                  <Sparkline values={series.map(p => Math.round(p.rate * 100))} max={100} area label={trendLabel('Pass rate', series)} className="h-16" />
                  <figcaption className="flex justify-between gap-2 text-caption text-muted-foreground">
                    <span>{when(series[0]!.at)}</span>
                    <span>{when(last.at)}</span>
                  </figcaption>
                </figure>
              ) : (
                <p className="m-0 text-body text-muted-foreground">One run so far: the trend line starts with the next one.</p>
              )}
            </Section>

            <Section id="by-asset" title="By asset">
              <Table stacked>
                <TableCaption>Each asset’s pass rate in the runs that checked it, oldest to latest.</TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Asset</TableHead>
                    <TableHead scope="col">Trend</TableHead>
                    <TableHead scope="col" className="text-right">
                      Latest
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      Change
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {assets.map(asset => {
                    const mine = latestOf(asset.series)
                    return (
                      <TableRow key={asset.slug}>
                        <TableCell label="Asset" className="text-foreground">
                          {asset.name}
                        </TableCell>
                        <TableCell label="Trend" className="w-40">
                          {asset.series.length ? (
                            <Sparkline
                              values={asset.series.map(p => Math.round(p.rate * 100))}
                              max={100}
                              label={trendLabel(`${asset.name} pass rate`, asset.series)}
                              className="w-32 text-foreground"
                            />
                          ) : (
                            'Not checked yet'
                          )}
                        </TableCell>
                        <TableCell label="Latest" className="text-right tabular-nums">
                          {mine ? percent(mine.rate) : '—'}
                        </TableCell>
                        <TableCell label="Change" className="text-right tabular-nums">
                          {mine?.change === undefined ? '—' : `${mine.change > 0 ? '+' : ''}${mine.change} pt`}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </Section>

            <Section id="failing-longest" title="Failing longest" lead="The cells failing now, the oldest first. Waived cells are left out.">
              {failing.length ? (
                <ol aria-labelledby="failing-longest" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
                  {failing.map(row => (
                    <li key={`${row.assetSlug}:${row.item}`} className="border-border border-b last:border-b-0">
                      <Link href={cellHref(row.assetSlug, row.item)} className={rowLink}>
                        <span className="text-body text-foreground">
                          {titleOf(row.item)} <span className="text-muted-foreground">on</span> {row.assetName}
                        </span>
                        <span className="text-caption text-muted-foreground">
                          {failingFor(daysBetween(row.since, now), row.since)} · {plural(row.streak, 'fail')} in a row
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="m-0 text-body text-muted-foreground">
                  {last.fail + last.error === 0 ? 'Nothing is failing: every check passes.' : 'Nothing is failing.'}
                </p>
              )}
            </Section>

            <Section id="recent-changes" title="Recent changes" lead={`Cells that regressed or got fixed in the last ${WINDOW_DAYS} days, the newest first.`}>
              {changes.length ? (
                <ul aria-labelledby="recent-changes" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
                  {changes.map(row => (
                    <li key={`${row.assetSlug}:${row.item}:${row.at.toISOString()}`} className="border-border border-b last:border-b-0">
                      <Link href={cellHref(row.assetSlug, row.item)} className={rowLink}>
                        <Badge variant="dot" color={row.kind === 'regression' ? 'red' : 'green'} size="compact">
                          {row.kind === 'regression' ? 'Regressed' : 'Fixed'}
                        </Badge>
                        <span className="text-body text-foreground">
                          {titleOf(row.item)} <span className="text-muted-foreground">on</span> {row.assetName}
                        </span>
                        <span className="ml-auto text-caption text-muted-foreground">{when(row.at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-body text-muted-foreground">No regressions or fixes in the last {WINDOW_DAYS} days.</p>
              )}
            </Section>
          </div>
        )}
      </div>
    </Shell>
  )
}
