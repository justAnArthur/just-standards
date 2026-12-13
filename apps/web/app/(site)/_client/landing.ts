// The checker page's enhancements; it reads fully without them. The hero starts once the fonts are in (or after
// 700 ms, whichever comes first); the globe's code and data load only when its section comes near.
import { startAreas } from './areas.ts'
import { startScanForms } from './scan-form.ts'

export function startLanding({ reduced }: { reduced: boolean }) {
  const main = document.querySelector<HTMLElement>('#main')
  if (!main || 'started' in main.dataset) return
  main.dataset.started = ''

  startScanForms({ reduced })
  const fontsReady = Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 700))])
  void Promise.all([fontsReady, import('./hero.ts')]).then(([, { startHero }]) => startHero({ reduced }))
  startAreas({ reduced })
  startLeaderboard({ reduced })

  const globeSection = document.querySelector('[data-globe-section]')
  if (globeSection) {
    const near = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return
        near.disconnect()
        void import('./globe.ts').then(({ startGlobe }) => startGlobe({ reduced }))
      },
      { rootMargin: '800px 0px' },
    )
    near.observe(globeSection)
  }

  // sections fade up as they come in; with reduced motion they are simply there
  const sections = document.querySelectorAll('[data-reveal]')
  if (reduced) sections.forEach(s => s.classList.add('in'))
  else {
    const reveal = new IntersectionObserver(
      entries => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          e.target.classList.add('in')
          reveal.unobserve(e.target)
        }
      },
      { rootMargin: '0px 0px -15% 0px' },
    )
    sections.forEach(s => reveal.observe(s))
  }

  // links to the form scroll to the top and put the cursor in the field
  for (const a of document.querySelectorAll('[data-to-form]'))
    a.addEventListener('click', event => {
      event.preventDefault()
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
      document.getElementById('url')?.focus({ preventScroll: true })
    })
}

// the leaderboard rows come in one after another when the grid scrolls into view
function startLeaderboard({ reduced }: { reduced: boolean }) {
  const lb = document.querySelector('.lb')
  if (!lb) return
  if (reduced) {
    lb.classList.add('in')
    return
  }
  lb.querySelectorAll('.lb-cat').forEach((cat, c) =>
    cat.querySelectorAll<HTMLElement>('.lb-row').forEach((row, r) => row.style.setProperty('--d', String(c + r))),
  )
  const io = new IntersectionObserver(
    ([e]) => {
      if (!e?.isIntersecting) return
      lb.classList.add('in')
      io.disconnect()
    },
    { threshold: 0.15 },
  )
  io.observe(lb)
}
