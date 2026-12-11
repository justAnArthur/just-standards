// The product shot: sample assets × real items of six packs, one cell (ACTIVE) played from fail to pass.
import { ACTIVE, heroGrid, kindWord, SAMPLE_LABEL, type SampleState, worstState } from './data.ts'

const LEGEND: SampleState[] = ['pass', 'fail', 'running', 'pr-open', 'waived', 'na']

/** The hero grid: sample assets × real items, one cell (ACTIVE) played from fail to pass. With `done`, the same grid
 * once every item that applies has passed: the close of the page. */
export function Grid({ done = false }: { done?: boolean }) {
  const hero = heroGrid()
  const groups = hero.groups
  const rows = done
    ? hero.rows.map(row => ({
        ...row,
        cells: row.cells.map(cell => ({ ...cell, state: cell.state === 'na' || cell.state === 'waived' ? cell.state : ('pass' as const) })),
      }))
    : hero.rows
  const played = ['fail', 'running', 'pr-open', 'pass'] as const
  return (
    <figure className={done ? 'ls-grid-figure ls-grid-done' : 'ls-grid-figure'}>
      <div className="ls-grid-head">
        {done ? (
          <figcaption>The same sample grid, once every item that applies passes. Waivers stay visible.</figcaption>
        ) : (
          <>
            <figcaption>
              Sample grid: six assets against {groups.reduce((sum, group) => sum + group.columns.length, 0)} items of six packs
              <span className="ls-grid-cut-3">, the first three shown at this width</span>
              <span className="ls-grid-cut-2">, each pack folded to its worst cell at this width</span>.
            </figcaption>
            <ul className="ls-legend" aria-label="Cell states">
              {LEGEND.map(state => (
                <li key={state}>
                  <span className="ls-cell" data-state={state} aria-hidden="true" />
                  {SAMPLE_LABEL[state]}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="ls-grid-scroll">
        <table className="ls-grid">
          <colgroup>
            <col className="ls-col-asset" />
            {groups.map(group => [
              <col key={group.pack} span={group.columns.length} data-pack={group.pack} />,
              <col key={`${group.pack}-gap`} className="ls-col-gap" data-pack={group.pack} />,
            ])}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="ls-grid-corner">
                <span className="ls-sr">Asset</span>
              </th>
              {groups.map(group => [
                <th key={group.pack} scope="colgroup" colSpan={group.columns.length} className="ls-grid-pack" data-pack={group.pack}>
                  {group.title}
                </th>,
                <td key={`${group.pack}-gap`} className="ls-grid-gap" data-pack={group.pack} />,
              ])}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const active = !done && row.name === ACTIVE.asset
              return (
                <tr key={row.name} className={active ? 'ls-grid-active' : undefined} data-kind={row.kind}>
                  <th scope="row">
                    <span className="ls-grid-asset">{row.name}</span>
                    {active ? (
                      <span className="ls-grid-status">
                        {played.map(state => (
                          <span key={state} className="ls-play-label" data-step={state}>
                            {state === 'pass' ? `Passed on the PR's preview · ${ACTIVE.item}` : `${SAMPLE_LABEL[state]} · ${ACTIVE.item}`}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="ls-grid-kind">{kindWord(row.kind)}</span>
                    )}
                  </th>
                  {row.cells.map((cell, index) => {
                    const pack = cell.key.split('/')[0]
                    const last = row.cells[index + 1]?.key.split('/')[0] !== pack
                    const isPlayed = active && cell.key === ACTIVE.item
                    return [
                      <td key={cell.key} data-pack={pack}>
                        {isPlayed ? (
                          <span className="ls-cell ls-played" title={`${cell.label}: fixed by a worker`} aria-hidden="true">
                            {played.map(state => (
                              <span key={state} className="ls-cell ls-play" data-state={state} data-step={state} />
                            ))}
                          </span>
                        ) : (
                          <span className="ls-cell" data-state={cell.state} title={`${cell.label}: ${SAMPLE_LABEL[cell.state]}`} aria-hidden="true" />
                        )}
                        <span className="ls-sr">
                          {cell.label}: {isPlayed ? 'Fail, then fixed by a worker and passed' : SAMPLE_LABEL[cell.state]}
                        </span>
                      </td>,
                      last && <td key={`${pack}-gap`} className="ls-grid-gap" data-pack={pack} />,
                    ]
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        <table className="ls-grid-compact">
          <thead>
            <tr>
              <th scope="col">
                <span className="ls-sr">Asset</span>
              </th>
              {groups.map(group => (
                <th key={group.pack} scope="col">
                  {group.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const active = !done && row.name === ACTIVE.asset
              return (
                <tr key={row.name} className={active ? 'ls-grid-active' : undefined}>
                  <th scope="row">{row.name}</th>
                  {groups.map(group => {
                    const state = worstState(row.cells.filter(cell => cell.key.startsWith(`${group.pack}/`)).map(cell => cell.state))
                    const isPlayed = active && ACTIVE.item.startsWith(`${group.pack}/`)
                    return (
                      <td key={group.pack}>
                        {isPlayed ? (
                          <span className="ls-cell ls-played" aria-hidden="true">
                            {played.map(step => (
                              <span key={step} className="ls-cell ls-play" data-state={step} data-step={step} />
                            ))}
                          </span>
                        ) : (
                          <span className="ls-cell" data-state={state} aria-hidden="true" />
                        )}
                        <span className="ls-sr">
                          {group.title}: {isPlayed ? 'Fail, then fixed by a worker and passed' : SAMPLE_LABEL[state]}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
