// The footer (DESIGN.md §6): link columns, the check-glyph mark, the evidence line and the theme switch. The mark is a
// static SVG of the settled grid; footer.ts replaces it with a canvas that builds in. Legal pages (imprint, privacy,
// terms, accessibility statement) have no text yet, so they are not linked.
import { CANT, MANUAL, MET, NOT_MET, pattern, ROWS } from '../_client/footer-pattern.ts'

const COLS = 32
const STEP = 32
const CELL = 30
const CLASS: Record<number, string> = { [MET]: 'fm-met', [NOT_MET]: 'fm-not', [MANUAL]: 'fm-manual' }

function StaticMark() {
  const { states } = pattern(COLS)
  return (
    <svg className="footer-mark-static" viewBox={`0 0 ${COLS * STEP - 2} ${ROWS * STEP - 2}`} preserveAspectRatio="xMidYMid slice" focusable="false">
      {states.map((state, i) => {
        const x = (i % COLS) * STEP
        const y = Math.floor(i / COLS) * STEP
        if (state === CANT)
          return <rect key={i} x={x + 0.75} y={y + 0.75} width={CELL - 1.5} height={CELL - 1.5} fill="none" className="fm-cant" strokeWidth="1.5" />
        const cls = CLASS[state]
        return cls ? <rect key={i} x={x} y={y} width={CELL} height={CELL} className={cls} /> : null
      })}
    </svg>
  )
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="panel footer-panel">
        <div className="footer-top">
          <a className="wordmark" href="/">
            <i className="mark" aria-hidden="true" />
            just-standards
          </a>
          <nav aria-label="Footer">
            <div>
              <p>Product</p>
              <ul>
                <li>
                  <a href="/#how">How it works</a>
                </li>
                <li>
                  <a href="/#areas">What we check</a>
                </li>
                <li>
                  <a href="/#price">Price</a>
                </li>
                <li>
                  <a href="/#faq">FAQ</a>
                </li>
              </ul>
            </div>
            <div>
              <p>Start</p>
              <ul>
                <li>
                  <a href="/scan">Free scan</a>
                </li>
                <li>
                  <a href="/waitlist">Waitlist</a>
                </li>
                <li>
                  <a href="/sign-in">Sign in</a>
                </li>
              </ul>
            </div>
          </nav>
        </div>
        <div className="footer-mark" data-footer-mark aria-hidden="true">
          <StaticMark />
        </div>
        <div className="footer-bottom">
          <span>© 2026 just-standards</span>
          <span>Evidence, checked against a named version of the standard.</span>
          <div className="theme-switch" data-theme-switch role="group" aria-label="Colour theme">
            <button type="button" data-mode="light" aria-pressed="false">
              Light
            </button>
            <button type="button" data-mode="dark" aria-pressed="false">
              Dark
            </button>
            <button type="button" data-mode="auto" aria-pressed="true">
              Auto
            </button>
          </div>
        </div>
      </div>
    </footer>
  )
}
