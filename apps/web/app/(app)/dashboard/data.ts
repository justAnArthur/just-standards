// The table of every business the user sees, from each business's grid: what the dashboard draws and polls.
import { adoptionOf, type BusinessSummary } from '../../../src/businesses/index.ts'
import type { Db } from '../../../src/db/index.ts'
import { failStale } from '../../../src/execution/index.ts'
import { fixOverlay, overlayFixes } from '../../../src/fixes/index.ts'
import { type Dashboard, dashboardOf, gridOf } from '../../../src/results/index.ts'

export async function dashboardFor(database: Db, businesses: BusinessSummary[]): Promise<Dashboard> {
  const entries = await Promise.all(
    businesses.map(async business => {
      await failStale(database, business.id)
      const standards = await adoptionOf(database, business.id)
      const grid = await gridOf(database, business, standards.grid)
      // Fix runs under way, and the PRs they opened, on their cells.
      const cells = overlayFixes(grid.cells, await fixOverlay(database, business.id))
      return { business: { slug: business.slug, name: business.name, account: business.account }, grid: { ...grid, cells } }
    }),
  )
  return dashboardOf(entries)
}
