// The header: its state over the dark band, and the menu for narrow screens.
import { startTheme } from './theme.ts'

export function startNav() {
  const nav = document.querySelector<HTMLElement>('[data-nav]')
  // once per page (React runs effects twice in development)
  if (!nav || 'started' in nav.dataset) return
  nav.dataset.started = ''
  startTheme()
  const globeSection = document.querySelector('[data-globe-section]')

  // the pills stay light over the dark band; the action inverts (only the checker page has the band)
  if (globeSection)
    new IntersectionObserver(([e]) => nav.classList.toggle('on-dark', !!e?.isIntersecting), { rootMargin: '-0px 0px -92% 0px' }).observe(globeSection)

  const links = nav.querySelector<HTMLElement>('[data-nav-links]')!
  const button = nav.querySelector<HTMLButtonElement>('[data-nav-menu]')!
  const setOpen = (open: boolean) => {
    links.classList.toggle('open', open)
    button.setAttribute('aria-expanded', String(open))
    button.setAttribute('aria-label', open ? 'Close menu' : 'Menu')
  }
  button.addEventListener('click', () => setOpen(button.getAttribute('aria-expanded') !== 'true'))
  links.addEventListener('click', event => {
    if ((event.target as Element).closest('a')) setOpen(false)
  })
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || button.getAttribute('aria-expanded') !== 'true') return
    setOpen(false)
    button.focus()
  })
  document.addEventListener('pointerdown', event => {
    if (!nav.contains(event.target as Node)) setOpen(false)
  })
  // leaving the narrow layout closes the panel
  matchMedia('(min-width: 961px)').addEventListener('change', event => event.matches && setOpen(false))
}
