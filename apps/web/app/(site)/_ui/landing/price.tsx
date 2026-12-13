// 7. Price: the free scan and the watch, with founding as a discount strip on the watch (DESIGN.md §6).

export function Price() {
  return (
    <section className="section" id="price" aria-labelledby="price-title" data-reveal>
      <span className="eyebrow">
        <i />
        Price
      </span>
      <h2 id="price-title" className="section-title">
        Free to scan.
        <br />
        €9 a site to watch.
      </h2>
      <div className="panel panel-wide">
        <div className="pr-grid">
          <article className="pr-card pr-free" aria-labelledby="pr-free-h">
            <h3 id="pr-free-h">Free scan</h3>
            <p className="pr-price">
              <span>€0</span>
            </p>
            <ul className="pr-list">
              <li>Any website, every area</li>
              <li>Evidence and sources for each finding</li>
              <li>One saved result, deleted after 30 days</li>
              <li>No continuous watch, no history</li>
            </ul>
            <a className="btn btn-ghost" href="#url" data-to-form>
              Check a site
            </a>
          </article>

          <article className="pr-card pr-watch" aria-labelledby="pr-watch-h">
            <h3 id="pr-watch-h">Watch a site</h3>
            <p className="pr-price">
              <span>€9</span> per site a month
            </p>
            <ul className="pr-list">
              <li>Re-checked continuously, with alerts when something drifts</li>
              <li>A monthly report and the full history</li>
              <li>One fix a month per site, run by us</li>
              <li>Your studio&apos;s name on reports from 5 sites</li>
            </ul>
            <div className="pr-meta">
              <span className="pr-meta-k">Each site is priced by its own band</span>
              <ul className="pr-bands" aria-label="Price per site a month, by number of sites">
                <li>
                  <span>1–9 sites</span> <b>€9</b>
                </li>
                <li>
                  <span>10–29</span> <b>€7</b>
                </li>
                <li>
                  <span>30+</span> <b>€6</b>
                </li>
              </ul>
            </div>
            <p className="pr-example">For example, 10 sites cost €88 a month; 30 sites, €227.</p>
            <a className="btn btn-primary" href="/waitlist">
              Join the waitlist
            </a>
          </article>

          <aside className="pr-card pr-founding" aria-labelledby="pr-founding-h">
            <span className="pr-pill">Founding offer</span>
            <div className="pr-founding-t">
              <h4 id="pr-founding-h">Your first 3 sites on Watch at €5 a month for 12 months</h4>
              <p>
                For the first 50 accounts or until 28 February 2027, whichever comes first. A refundable reservation, not a charge today. After that, €9 a site.
              </p>
            </div>
            <a className="btn btn-ink" href="/waitlist#founding=1">
              Reserve a founding spot
            </a>
          </aside>
        </div>
      </div>
      <p className="after-panel muted">
        Prices exclude VAT. Yearly: 12 months for the price of 10.
        <br />
        Fixes with your own agent are always free; we can also run them with your Anthropic key (3 runs a site each month, then €1 a run) or ours (the
        model&apos;s cost × 2 + €1, estimated and capped before it starts).
      </p>
    </section>
  )
}
