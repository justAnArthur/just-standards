// The page for an address that doesn't exist: says so, and links home and to the scan (DESIGN.md section pattern).
import { Chrome } from './chrome.tsx'
import { Footer } from './footer.tsx'
import { Nav } from './nav.tsx'

export function NotFoundPage() {
  return (
    <>
      <Nav />
      <main id="main">
        <section className="section nf" aria-labelledby="nf-title">
          <span className="eyebrow">
            <i />
            Not found
          </span>
          <h1 id="nf-title" className="section-title">
            This page
            <br />
            doesn&apos;t exist.
          </h1>
          <p className="section-lede">
            The address may have a typo, or the page has moved. A scan result opens only from its whole link, the part after the # included.
          </p>
          <div className="nf-actions">
            <a className="btn btn-primary" href="/">
              Go to the home page
            </a>
            <a className="btn btn-ghost" href="/scan">
              Scan a site
            </a>
          </div>
        </section>
      </main>
      <Footer />
      <Chrome />
    </>
  )
}
