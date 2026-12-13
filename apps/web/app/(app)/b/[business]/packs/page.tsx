import { coverageOf, cellsOfPack } from '@justanarthur/modo-ui-standards'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { adoptionOf, recipeOf } from '../../../../../src/businesses/index.ts'
import { failStale } from '../../../../../src/execution/index.ts'
import { gridOf } from '../../../../../src/results/index.ts'
import { plural, signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import { loadBusiness } from '../load.ts'
import { ItemPane } from '../panes.tsx'
import { packGroups } from '../standards-view.ts'
import { BusinessTabs } from '../tabs.tsx'
import { PackPane } from './pack-pane.tsx'
import { type Following, PackRows, type RowGroup } from './pack-rows.tsx'

export const dynamic = 'force-dynamic'

/**
 * Every pack the business can follow: the built-in ones and its account's pack sources'. A pack opens in the side pane
 * (`?pack=<id>`), and its items from there (`?item=<pack/item>`, the pack kept to come back to).
 */
export default async function PacksPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string }>
  searchParams: Promise<{ pack?: string; item?: string; cell?: string }>
}) {
  const { user, database, nav } = await signedInPage()
  const { business: slug } = await params
  const query = await searchParams
  const business = await loadBusiness(database, user.id, slug, 'packs')
  // A cell lives on the grid: the item pane's cells open there.
  if (query.cell) redirect(`/b/${slug}?cell=${encodeURIComponent(query.cell)}`)
  await failStale(database, business.id)
  const standards = await adoptionOf(database, business.id)
  const { catalog, defaults, engine } = standards
  const grid = await gridOf(database, business, standards.grid)
  const here = `/b/${slug}`

  const followed = new Set(engine.packs)
  const following = (pack: string): Following =>
    defaults.includes(pack) ? (followed.has(pack) ? 'default' : 'default-unused') : followed.has(pack) ? 'some-assets' : 'not-followed'
  const coverage = (pack: string) => {
    const cells = cellsOfPack(grid.cells, pack)
    return cells.some(cell => cell.state !== 'unchecked' && cell.state !== 'waived') ? coverageOf(cells).value : undefined
  }
  const shas = new Map(catalog.flatMap(({ source }) => (source ? [[source.repo, source.sha] as const] : [])))
  const groups: RowGroup[] = packGroups(catalog).map(group => ({
    id: group.id,
    title: group.title,
    ...(group.source ? { source: { repo: group.source, sha: shas.get(group.source) ?? '' } } : {}),
    packs: group.packs.map(pack => ({
      id: pack.id,
      title: pack.title,
      ...(pack.description ? { description: pack.description } : {}),
      version: pack.version,
      items: pack.items.length,
      following: following(pack.id),
      ...(coverage(pack.id) === undefined ? {} : { coverage: coverage(pack.id) }),
    })),
  }))
  const sources = groups.filter(group => group.source).length

  // The pane: an item over its pack, else the pack. An unknown id opens nothing.
  const pack = catalog.find(entry => entry.pack.id === query.pack)?.pack
  let pane: ReactNode
  const found = query.item ? catalog.flatMap(({ pack }) => pack.entries.map(item => ({ item, pack }))).find(({ item }) => item.key === query.item) : undefined
  if (found)
    pane = (
      <ItemPane
        item={found.item}
        pack={found.pack}
        business={grid.business}
        cells={grid.cells.filter(cell => cell.item === found.item.key)}
        recipe={await recipeOf(database, business.accountId, found.item.key)}
        now={Date.now()}
      />
    )
  else if (pack) pane = <PackPane slug={slug} pack={pack} business={grid.business} cells={grid.cells} />
  // Closing an item opened from a pack goes back to the pack.
  const paneClose = found && pack ? `${here}/packs?pack=${encodeURIComponent(pack.id)}` : `${here}/packs`
  const editStandards = grid.run ? `${here}/settings#packs` : `${here}?change=standards`

  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[{ label: 'Businesses', href: '/dashboard' }, { label: business.name, href: here }, { label: 'Packs' }]}
      pane={pane}
      paneLabel="Details"
      paneClose={paneClose}
      paneModal
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="m-0 text-display text-foreground">{business.name}</h1>
          <p className="m-0 text-body text-muted-foreground">
            {plural(catalog.length, 'pack')} it can follow, {followed.size} followed · {sources ? `${plural(sources, 'pack source')}` : 'built-in packs only'}
          </p>
        </header>
        <BusinessTabs slug={slug} current="packs" />
        <PackRows groups={groups} active={found ? undefined : pack?.id} />
        <p className="m-0 text-caption text-muted-foreground">
          Change what the business follows in{' '}
          <Link href={editStandards} className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
            its standards
          </Link>
          ; {sources ? 'add another registry of standards' : 'add your own registry of standards'} in{' '}
          <Link
            href={`/a/${business.account.slug}/settings#packs`}
            className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
          >
            @{business.account.login}’s packs
          </Link>
          .
        </p>
      </div>
    </Shell>
  )
}
