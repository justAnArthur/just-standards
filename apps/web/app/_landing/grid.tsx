// The product shot: sample assets × real items of the sample's packs. The catalog is read here, on the server; the
// grid itself is live (live-grid.tsx).
import { heroGrid, type Sample } from './data.ts'
import { LiveGrid } from './live-grid.tsx'

/** A sample grid, which fixes its active cell and two more red cells on its own and lets a visitor fix the rest. With
 * `done`, the same grid once every item that applies has passed: the close of the page. */
export function Grid({ sample, done = false }: { sample: Sample; done?: boolean }) {
  const { groups, rows } = heroGrid(sample)
  // After the active cell, the first red cell of two other assets.
  const more = rows
    .filter(row => row.name !== sample.active.asset)
    .flatMap(row => {
      const red = row.cells.find(cell => cell.state === 'fail')
      return red ? [{ asset: row.name, item: red.key }] : []
    })
    .slice(0, 2)
  return <LiveGrid groups={groups} rows={rows} queue={done ? [] : [sample.active, ...more]} done={done} />
}
