// 5. The globe, on the dark band: a square per country with at least K_MIN scanned sites, and one per continent for the
// rest; never a single site. globe.ts draws it once the section comes near.
import { K_MIN, type SiteData, scanDate } from '../../_data/index.ts'
import { PixelEdge } from './squares.tsx'

export function Globe({ data }: { data: SiteData }) {
  const date = scanDate(data)
  return (
    <section className="globe-section" aria-labelledby="globe-title" data-globe-section>
      <PixelEdge seed={11} flip />
      <div className="globe-inner">
        <span className="eyebrow eyebrow-dark">
          <i />
          Real scans
        </span>
        <h2 id="globe-title" className="section-title">
          Every square is a place
          <br />
          we scanned.
        </h2>
        <div className="globe-stage">
          <canvas
            className="globe"
            data-globe
            tabIndex={0}
            role="img"
            aria-label={`Globe of the ${data.scanned} websites we scanned on ${date}, as squares by country, or by continent where a country has fewer than ${K_MIN}. Drag it or use the arrow keys to turn it.`}
          />
          <div className="tip tip-globe" data-globe-tip />
        </div>
        <p className="globe-key">
          <span className="key">
            <i className="sq sq-light" />
            most miss no must-have
          </span>
          <span className="key">
            <i className="sq sq-not_met" />
            most miss a must-have
          </span>
        </p>
        <p className="globe-note">
          {data.scanned} organisations&apos; home pages in {data.countries} countries, scanned on {date}. A square is a country with at least {K_MIN} of them,
          or a continent&apos;s others together; no site is shown alone. Drag to turn the globe, hover a square for its figures.
        </p>
      </div>
      <PixelEdge seed={53} />
    </section>
  )
}
