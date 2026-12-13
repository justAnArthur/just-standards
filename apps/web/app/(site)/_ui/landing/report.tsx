// 2. How kinds of sites stand: per kind of site, figures over every site of that kind we scanned (at least K_MIN of
// them, so no figure is one site's), never a ranking of single sites.
import { K_MIN, type SiteData, scanDate } from '../../_data/index.ts'

export function Report({ data }: { data: SiteData }) {
  const date = scanDate(data)
  return (
    <section className="section" id="report" aria-labelledby="report-title" data-reveal>
      <span className="eyebrow">
        <i />
        Real scans
      </span>
      <h2 id="report-title" className="section-title">
        How sites stand,
        <br />
        kind by kind.
      </h2>
      <p className="section-lede">
        What the sites we scanned on {date} met, by kind of site: the median share of the measured checks, and how many miss a must-have. Scan yours to see
        where it would land.
      </p>
      <div className="lb-actions">
        <a className="btn btn-primary" href="#url" data-to-form>
          Check your site
        </a>
      </div>
      <div className="panel panel-wide">
        <div className="lb">
          <ul className="lb-grid">
            {data.kinds.map(kind => {
              const median = Math.round(kind.median * 100)
              const rows: [string, string, boolean][] = [
                ['Median share of checks met', `${median}%`, false],
                ['Sites scanned', String(kind.sites), false],
                ['Miss a must-have', `${kind.withMust} of ${kind.sites}`, kind.withMust > 0],
              ]
              return (
                <li className="lb-cat" key={kind.kind}>
                  <h3>{kind.title}</h3>
                  <dl className="lb-rows">
                    {rows.map(([label, value, flag]) => (
                      <div className="lb-row" key={label}>
                        <dt className="lb-name">{label}</dt>
                        {flag && <i className="sq sq-not_met lb-flag" aria-hidden="true" />}
                        <dd className="lb-pct">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              )
            })}
          </ul>
          <p className="lb-note">
            <i className="sq sq-not_met" aria-hidden="true" />
            Has must-haves not met. {data.scanned} sites scanned on {date}; every figure is over at least {K_MIN} of them, and no site is shown alone.
          </p>
        </div>
      </div>
    </section>
  )
}
