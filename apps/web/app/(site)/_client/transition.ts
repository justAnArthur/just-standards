// Page transitions between the site's pages: a field of check squares covers the page on leaving and clears on
// arriving. go(url) grows the field from where the visitor acted (the form, a button), then navigates. playEnter() on
// the next page starts with the field already covering it and clears it again. The hand-over is one sessionStorage
// entry, valid for the page it names. Under reduced motion none of this runs: go() navigates at once and playEnter()
// does nothing.

const KEY = 'tr'
const LEAVE_MS = 560
const ENTER_MS = 640
type State = 'met' | 'not_met' | 'manual' | 'couldnt_measure'
// colours are the theme's tokens, read when a cover is made
const TOKENS: Record<State, string> = { met: '--met', not_met: '--not-met', manual: '--manual', couldnt_measure: '--cant' }
function palette() {
  const cs = getComputedStyle(document.documentElement)
  const get = (name: string) => cs.getPropertyValue(name).trim()
  const colors = Object.fromEntries(Object.entries(TOKENS).map(([state, name]) => [state, get(name)])) as Record<State, string>
  return { colors, bg: get('--bg') }
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ease = (t: number) => 1 - Math.pow(1 - clamp(t), 3)
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
const roll = (r: number): State => (r < 0.5 ? 'met' : r < 0.68 ? 'not_met' : r < 0.84 ? 'manual' : 'couldnt_measure')
const route = (path: string) => path.replace(/\/$/, '') || '/'

export interface Site {
  href: string
  host: string
  shown: string
}

/** The address a visitor typed, as a site we can scan; null when it is not one. */
export function parseSite(raw: string | null | undefined): Site | null {
  const s = (raw ?? '').trim()
  if (!s || /\s/.test(s)) return null
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  if (!/^https?:$/.test(u.protocol) || !/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(u.hostname)) return null
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')
  return { href: u.href, host: u.hostname.replace(/^www\./, ''), shown: `${u.hostname}${path}${u.search}`.replace(/^www\./, '') }
}

function makeCover(fx: number, fy: number) {
  const canvas = document.createElement('canvas')
  canvas.className = 'tr-cover'
  canvas.setAttribute('aria-hidden', 'true')
  const dpr = Math.min(1.5, window.devicePixelRatio || 1)
  const W = window.innerWidth
  const H = window.innerHeight
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  const ctx = canvas.getContext('2d')!
  const { colors, bg } = palette()
  const size = W >= 1100 ? 36 : W >= 720 ? 30 : 24
  const cols = Math.ceil(W / size)
  const rows = Math.ceil(H / size)
  const ox = (W - cols * size) / 2
  const oy = (H - rows * size) / 2
  const px = fx * W
  const py = fy * H
  const maxD = Math.hypot(Math.max(px, W - px), Math.max(py, H - py))
  const cells: { x: number; y: number; delay: number; state: State }[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = ox + c * size
      const y = oy + r * size
      const d = Math.hypot(x + size / 2 - px, y + size / 2 - py) / maxD
      cells.push({ x, y, delay: d * 0.62 + hash(c, r) * 0.1, state: roll(hash(r + 3.3, c + 9.1)) })
    }
  document.documentElement.append(canvas)

  // p runs 0..1; 'leave' grows the squares, 'enter' takes them away
  function draw(p: number, mode: 'leave' | 'enter') {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const gap = 2
    for (const k of cells) {
      const g = ease((p - k.delay) / 0.28)
      const t = mode === 'leave' ? g : 1 - g
      if (t <= 0.001) continue
      const bs = (size + 0.6) * Math.min(1, t * 1.5)
      ctx.fillStyle = bg
      ctx.fillRect(k.x + (size - bs) / 2, k.y + (size - bs) / 2, bs, bs)
      const s = (size - gap) * t
      const x = k.x + (size - s) / 2
      const y = k.y + (size - s) / 2
      if (k.state === 'couldnt_measure') {
        const lw = Math.max(1, s * 0.1)
        ctx.strokeStyle = colors.couldnt_measure
        ctx.lineWidth = lw
        ctx.strokeRect(x + lw / 2, y + lw / 2, s - lw, s - lw)
      } else {
        ctx.fillStyle = colors[k.state]
        ctx.fillRect(x, y, s, s)
      }
    }
  }
  return { draw, remove: () => canvas.remove() }
}

function run(cover: ReturnType<typeof makeCover>, mode: 'leave' | 'enter', ms: number) {
  return new Promise<void>(resolve => {
    const t0 = performance.now()
    let done = false
    const end = () => {
      if (done) return
      done = true
      cover.draw(1, mode)
      resolve()
    }
    const tick = (now: number) => {
      if (done) return
      const p = clamp((now - t0) / ms)
      cover.draw(p, mode)
      if (p >= 1) end()
      else requestAnimationFrame(tick)
    }
    cover.draw(0, mode)
    requestAnimationFrame(tick)
    setTimeout(end, ms + 250) // a hidden tab pauses frames: still go on
  })
}

let leaving = false

/** Navigates to url, playing the leaving half first (or going at once under reduced motion). */
export function go(url: string, opts: { from?: Element | { x: number; y: number } } = {}) {
  const to = new URL(url, location.href).href
  if (leaving) return
  if (reduced()) {
    location.href = to
    return
  }
  const W = window.innerWidth
  const H = window.innerHeight
  let o = { x: W / 2, y: H / 2 }
  const f = opts.from
  if (f instanceof Element) {
    const r = f.getBoundingClientRect()
    o = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  } else if (f) o = f
  const fx = clamp(o.x / W)
  const fy = clamp(o.y / H)
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ to, fx, fy, t: Date.now() }))
  } catch {
    location.href = to
    return
  }
  leaving = true
  const cover = makeCover(fx, fy)
  void run(cover, 'leave', LEAVE_MS).then(() => {
    location.href = to
  })
}

let entered: Promise<void> | undefined

/** Plays the arrival if the last page left through go(); resolves when the page is clear. Runs once per page. */
export function playEnter(): Promise<void> {
  if (entered) return entered
  // coming back with the browser's back button must not show a stuck field
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return
    leaving = false
    document.querySelectorAll('.tr-cover').forEach(c => c.remove())
  })
  const root = document.documentElement
  const f = ((): { to: string; fx: number; fy: number; t: number } | null => {
    try {
      const stored = sessionStorage.getItem(KEY)
      sessionStorage.removeItem(KEY)
      return JSON.parse(stored ?? 'null')
    } catch {
      return null
    }
  })()
  const fresh = f && Date.now() - f.t < 10000 && route(new URL(f.to).pathname) === route(location.pathname)
  if (!f || !fresh || reduced()) {
    root.classList.remove('tr-in')
    return (entered = Promise.resolve())
  }
  const cover = makeCover(f.fx, f.fy)
  cover.draw(0, 'enter')
  root.classList.remove('tr-in')
  return (entered = run(cover, 'enter', ENTER_MS).then(() => cover.remove()))
}
