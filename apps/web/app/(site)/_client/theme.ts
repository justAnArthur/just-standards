// Light / dark: the choice (light, dark or auto = follow the system) is kept in localStorage and applied as
// <html data-theme="light|dark"> before first paint by the inline script in the layout's <head>. The switch is in the
// footer. Canvas code listens for `schemechange` on document.

const KEY = 'jsa-theme'
const MODES = ['light', 'dark', 'auto'] as const
type Mode = (typeof MODES)[number]
const root = document.documentElement
const system = matchMedia('(prefers-color-scheme: dark)')

const saved = (): Mode => {
  try {
    const mode = localStorage.getItem(KEY)
    return MODES.find(m => m === mode) ?? 'auto'
  } catch {
    return 'auto'
  }
}
const resolve = (mode: Mode) => (mode === 'auto' ? (system.matches ? 'dark' : 'light') : mode)

/** Colour tokens as the page resolves them now, for canvas drawing: tokens('ink', 'accent') -> { ink, accent }. */
export function tokens<K extends string>(...keys: K[]): Record<K, string> {
  const cs = getComputedStyle(root)
  return Object.fromEntries(keys.map(k => [k, cs.getPropertyValue(`--${k}`).trim()])) as Record<K, string>
}

function apply(mode: Mode) {
  const theme = resolve(mode)
  if (root.dataset.theme === theme) return
  root.dataset.theme = theme
  document.dispatchEvent(new CustomEvent('schemechange', { detail: { theme } }))
}

export function startTheme() {
  apply(saved())
  system.addEventListener('change', () => apply(saved()))
  const box = document.querySelector<HTMLElement>('[data-theme-switch]')
  if (!box) return
  const buttons = [...box.querySelectorAll<HTMLElement>('[data-mode]')]
  const mark = () => buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === saved())))
  mark()
  box.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLElement>('[data-mode]')
    const mode = MODES.find(m => m === button?.dataset.mode)
    if (!mode) return
    try {
      localStorage.setItem(KEY, mode)
    } catch {
      // storage refused (private mode): the choice holds for this page only
    }
    apply(mode)
    mark()
  })
}
