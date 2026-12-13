// 5. The globe, on the dark band: one square per scanned site, placed in the country its organisation is seated in.
// globe.ts draws it once the section comes near.
import { type SiteData, scanDate } from '../../_data/index.ts'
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
          Every square is a site
          <br />
          we scanned.
        </h2>
        <div className="globe-stage">
          <canvas
            className="globe"
            data-globe
            tabIndex={0}
            role="img"
            aria-label={`Globe of the ${data.scanned} websites we scanned on ${date}, each placed in the country its organisation is seated in. Drag it or use the arrow keys to turn it.`}
          />
          <div className="tip tip-globe" data-globe-tip />
        </div>
        <p className="globe-key">
          <span className="key">
            <i className="sq sq-light" />
            no must-have missed
          </span>
          <span className="key">
            <i className="sq sq-not_met" />
            must-haves not met
          </span>
        </p>
        <p className="globe-note">
          {data.scanned} organisations&apos; home pages in {data.countries} countries, scanned on {date}, each placed in the country it is seated in. Drag to
          turn the globe, hover a square for its result.
        </p>
      </div>
      <PixelEdge seed={53} />
    </section>
  )
}
