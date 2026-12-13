// The checker: the public landing page (DESIGN.md). Static; the field, tabs and globe are scripts on top.
import { siteData } from './_data/index.ts'
import { Chrome } from './_ui/chrome.tsx'
import { Footer } from './_ui/footer.tsx'
import { Areas } from './_ui/landing/areas.tsx'
import { Evidence } from './_ui/landing/evidence.tsx'
import { Faq } from './_ui/landing/faq.tsx'
import { Globe } from './_ui/landing/globe.tsx'
import { Hero } from './_ui/landing/hero.tsx'
import { How } from './_ui/landing/how.tsx'
import { Last } from './_ui/landing/last.tsx'
import { Price } from './_ui/landing/price.tsx'
import { Report } from './_ui/landing/report.tsx'
import { LandingScripts } from './_ui/landing/scripts.tsx'
import { Nav } from './_ui/nav.tsx'

export default function Checker() {
  const data = siteData()
  return (
    <>
      <Nav />
      <main id="main">
        <Hero data={data} />
        <Report data={data} />
        <How />
        <Areas data={data} />
        <Globe data={data} />
        <Evidence />
        <Price />
        <Faq />
        <Last />
      </main>
      <Footer />
      <Chrome />
      <LandingScripts />
    </>
  )
}
