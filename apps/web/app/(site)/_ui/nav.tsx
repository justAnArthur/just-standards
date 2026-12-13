// The header (DESIGN.md §6): the light pill with the mark and links, the menu button on narrow screens, and the dark
// action pill. nav.ts adds the menu and the state over the dark band.

export function Nav() {
  return (
    <header className="nav" data-nav>
      <div className="nav-pill">
        <a className="wordmark" href="/">
          <i className="mark" aria-hidden="true" />
          just-standards
        </a>
        <nav aria-label="Main" id="nav-links" data-nav-links>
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
        </nav>
        <button className="nav-menu" type="button" aria-expanded="false" aria-controls="nav-links" aria-label="Menu" data-nav-menu>
          <span aria-hidden="true" />
        </button>
      </div>
      <a className="nav-cta" href="/waitlist" aria-label="Join the waitlist">
        <span className="nav-cta-label" aria-hidden="true">
          <span>
            <b>Join the </b>waitlist
          </span>
        </span>
        <span className="nav-cta-go" aria-hidden="true">
          <Arrow />
        </span>
      </a>
    </header>
  )
}

export function Arrow({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  )
}
