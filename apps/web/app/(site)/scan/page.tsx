// The scan and its result, one page (DESIGN.md §7, "Scan in place"). The link's token lives only in the URL's fragment
// (`/scan#<id>`), so the server never sees it: the page is static, and report.tsx reads the fragment, starts or follows
// the scan through /api/scans and renders the real result. A fragment `#url=<address>` (from the checker's form)
// starts a scan of that address.
import type { Metadata } from 'next'
import { anonymousItems } from '../../../src/catalog/index.ts'
import { Chrome } from '../_ui/chrome.tsx'
import { Footer } from '../_ui/footer.tsx'
import { Nav } from '../_ui/nav.tsx'
import { ScanReport } from './report.tsx'

export const metadata: Metadata = {
  title: 'Scan a site: just-standards',
  description: 'A free scan of a website for law, search, speed, safety, usability and trust, with the evidence and the source for each finding.',
  // the served page is only the scan form: a result is rendered in the browser from its link's fragment, which no
  // crawler sees, and the API answers it with noindex
  referrer: 'no-referrer',
}

export default function ScanPage() {
  return (
    <>
      <Nav />
      <main id="main" className="rs-page" data-rs>
        <ScanReport items={anonymousItems()}>
          <section className="rs-terms" aria-labelledby="rs-terms-t">
            <h2 id="rs-terms-t" className="rs-terms-h">
              How the scan reads a site
            </h2>
            <div className="rs-t-card">
              <h3>We do</h3>
              <ul>
                <li>Open public pages in a real browser, a few at a time, with pauses between requests to the same site.</li>
                <li>Fetch a few of those pages again as search and AI crawlers (Googlebot, GPTBot, ClaudeBot), to see whether they get the same page.</li>
                <li>Read what any browser can read: pages, headers, robots.txt, the sitemap.</li>
                <li>Keep the evidence for each finding, so you can see why a square is that color.</li>
              </ul>
            </div>
            <div className="rs-t-card">
              <h3>We don&apos;t</h3>
              <ul>
                <li>Log in, fill in or send forms, or buy anything.</li>
                <li>Load-test your site or try to break in.</li>
                <li>Keep a free scan after 30 days: it is deleted.</li>
              </ul>
            </div>
          </section>
        </ScanReport>
      </main>
      <Footer />
      <Chrome />
    </>
  )
}
