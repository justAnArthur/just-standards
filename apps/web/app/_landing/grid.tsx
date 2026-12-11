// The product shot: sample assets × real items of six packs. The catalog is read here, on the server; the grid itself
// is live (live-grid.tsx).
import { ACTIVE, heroGrid } from './data.ts'
import { LiveGrid } from './live-grid.tsx'

/** The hero grid, which fixes ACTIVE and two more red cells on its own and lets a visitor fix the rest. With `done`,
 * the same grid once every item that applies has passed: the close of the page. */
export function Grid({ done = false }: { done?: boolean }) {
  const { groups, rows } = heroGrid()
  // After ACTIVE, the first red cell of two other assets.
  const more = rows
    .filter(row => row.name !== ACTIVE.asset)
    .flatMap(row => {
      const red = row.cells.find(cell => cell.state === 'fail')
      return red ? [{ asset: row.name, item: red.key }] : []
    })
    .slice(0, 2)
  return <LiveGrid groups={groups} rows={rows} queue={done ? [] : [ACTIVE, ...more]} done={done} />
}
