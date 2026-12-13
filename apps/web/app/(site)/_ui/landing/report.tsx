// 2. The leaderboard: per kind of site, the three real scans that met the largest share of what was measured. No
// organisation is named (owner's decision pending): a row is its country, by code and name.
import { type SiteData, scanDate } from '../../_data/index.ts'

const ONE: Record<string, string> = {
  studio: 'A studio',
  shop: 'An online shop',
  product: 'A product company',
  public: 'A public body',
  ngo: 'A non-profit',
  media: 'A publisher',
}

export function Report({ data }: { data: SiteData }) {
  const date = scanDate(data)
  const boards = data.boards.filter(board => board.rows.length > 0)
  return (
    <section className="section" id="report" aria-labelledby="report-title" data-reveal>
      <span className="eyebrow">
        <i />
        Real scans
      </span>
      <h2 id="report-title" className="section-title">
        How sites stand,
        <br />
        area by area.
      </h2>
      <p className="section-lede">
        The share of the measured checks each site met on {date}: the top three of each kind of site we scanned. Scan yours to see where it would land.
      </p>
      <div className="lb-actions">
        <a className="btn btn-primary" href="#url" data-to-form>
          Check your site
        </a>
      </div>
      <div className="panel panel-wide">
        <div className="lb">
          <ul className="lb-grid">
            {boards.map(board => (
              <li className="lb-cat" key={board.kind}>
                <h3>{board.title}</h3>
                <ol className="lb-rows">
                  {board.rows.map((row, i) => {
                    const pct = row.of ? Math.round((100 * row.met) / row.of) : 0
                    const verdict = row.must ? `${row.must} must-have${row.must > 1 ? 's' : ''} not met` : 'no must-have missed'
                    return (
                      <li className="lb-row" key={`${row.cc}-${i}`}>
                        <span className="lb-rank" aria-hidden="true">
                          {i + 1}
                        </span>
                        <span className="lb-logo" aria-hidden="true">
                          {row.cc}
                        </span>
                        <span className="lb-name">{row.country}</span>
                        {row.must > 0 && <i className="sq sq-not_met lb-flag" aria-hidden="true" />}
                        <span className="lb-pct" aria-hidden="true">
                          {pct}%
                        </span>
                        <span className="sr-only">
                          Rank {i + 1}, {ONE[board.kind]} in {row.country}, {pct}% of the measured checks met, {verdict}
                        </span>
                      </li>
                    )
                  })}
                </ol>
              </li>
            ))}
          </ul>
          <p className="lb-note">
            <i className="sq sq-not_met" aria-hidden="true" />
            Has must-haves not met. {data.scanned} sites scanned on {date}, shown by kind and country only; a share counts met of the checks that could be
            measured.
          </p>
        </div>
      </div>
    </section>
  )
}
