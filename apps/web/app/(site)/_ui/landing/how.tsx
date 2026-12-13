// 3. How it works: three steps. Step 02's card shows the format of a finding (the sample's own words), not a result.
import { FillSquares, FixRow } from './squares.tsx'

export function How() {
  return (
    <section className="section" id="how" aria-labelledby="how-title" data-reveal>
      <span className="eyebrow">
        <i />
        How it works
      </span>
      <h2 id="how-title" className="section-title">
        Paste a link.
        <br />
        Read the evidence.
      </h2>
      <ol className="steps">
        <li className="panel step">
          <div className="step-art art-scan" aria-hidden="true">
            <span className="url-pill">https://your-site.com</span>
            <span className="fill">
              <FillSquares />
            </span>
          </div>
          <p className="step-n">01</p>
          <h3>Scan</h3>
          <p>Paste any address. We open its public pages the way a visitor&apos;s browser does: no login, nothing to install.</p>
        </li>
        <li className="panel step">
          <div className="step-art art-evidence" aria-hidden="true">
            <span className="mini-meta">
              <i className="sq sq-not_met" />
              Lawful · must-have · not met
            </span>
            <span className="mini-title">The site says which company runs it</span>
            <span className="mini-quote">no company name with its legal form; no address with a postcode</span>
            <span className="mini-src">Source: E-Commerce Directive 2000/31/EC, Art. 5</span>
          </div>
          <p className="step-n">02</p>
          <h3>Read the evidence</h3>
          <p>Every finding shows what we read, where, and why it matters. Every finding says met or not met, and why.</p>
        </li>
        <li className="panel step">
          <div className="step-art art-fix" aria-hidden="true">
            <span className="fixrow">
              <FixRow />
            </span>
            <span className="prompt">Paste into your coding agent ↵</span>
          </div>
          <p className="step-n">03</p>
          <h3>Fix it, keep it fixed</h3>
          <p>Each finding comes with a fix prompt for your coding agent. A watch re-checks the site as the standard grows and tells you what changed.</p>
        </li>
      </ol>
    </section>
  )
}
