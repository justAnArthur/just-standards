// 1. The hero: the field of checks (hero.ts draws it from real findings), the scan field, then the scroll transition
// into one square. Without scripts the form leads to /scan; the address field has no name, so it never travels in a
// query string (request logs keep those): the script sends it in the scan page's fragment instead.
import { type SiteData, scanDate } from '../../_data/index.ts'

const words = (line: string) =>
  line.split(' ').flatMap((w, i) => [
    i ? ' ' : null,
    <span key={i} className="w">
      {w}
    </span>,
  ])

export function Hero({ data }: { data: SiteData }) {
  return (
    <section className="hero" data-hero aria-labelledby="hero-title">
      <div className="hero-pin">
        <canvas className="field" data-field aria-hidden="true" />
        <div className="hero-copy" data-hero-copy>
          <h1 id="hero-title" className="display" data-words>
            <span className="line">{words('Check any website')}</span> <span className="line">{words('against one standard')}</span>
          </h1>
          <p className="lede" data-fade>
            Law, search, speed, safety, usability and trust, checked in one pass, with the evidence for every finding. Free, in about a minute.
          </p>
          <form className="scan" action="/scan" method="get" data-fade data-scan-form>
            <span className="tr-lamps" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <label className="sr-only" htmlFor="url">
              Website address
            </label>
            <input id="url" type="url" inputMode="url" autoComplete="url" placeholder="https://your-site.com" required aria-describedby="url-msg" />
            <button className="btn btn-primary" type="submit">
              Check the site
            </button>
          </form>
          <p className="tr-line" data-fade>
            <span className="tr-chip" data-url-chip hidden>
              <i className="sq sq-met" aria-hidden="true" />
              <span>
                Will check <b data-url-host />
              </span>
            </span>
            <span className="tr-msg" id="url-msg" data-url-msg role="alert" hidden />
          </p>
          <p className="privacy" data-fade>
            We read public pages only, as a visitor would. Free scan results are deleted after 30 days.
          </p>
        </div>
        <p className="field-note" data-field-note>
          <span className="key">
            <i className="sq sq-met" />
            met
          </span>
          <span className="key">
            <i className="sq sq-not_met" />
            not met
          </span>
          <span className="key">
            <i className="sq sq-manual" />
            needs a manual review
          </span>
          <span className="key">
            <i className="sq sq-couldnt_measure" />
            couldn&apos;t measure
          </span>
          <span className="src">
            Each square is one check on one of the {data.scanned} sites we scanned on {scanDate(data)}; hover one to read it.
          </span>
        </p>
        <div className="tip" data-tip />
      </div>
      <h2 className="display second" data-second aria-label="One site, every check, one report.">
        <span className="line" aria-hidden="true">
          <span className="w">One</span> <span className="w">site,</span> <span className="glyph" data-glyph /> <span className="w">every</span>{' '}
          <span className="w">check,</span>
        </span>
        <span className="line" aria-hidden="true">
          <span className="w">one</span> <span className="w">report.</span>
        </span>
      </h2>
    </section>
  )
}
