// The footer's mark: a grid of check squares in which the met ones form a tick. It builds in from the edges when the
// footer scrolls into view, then idles with the odd re-check. Without scripts the same settled grid is the static SVG.
import { CANT, type Cell, EMPTY, FAINT, hash, MANUAL, MET, NOT_MET, pattern, ROWS } from './footer-pattern.ts'
import { tokens } from './theme.ts'

const GAP = 2
let COLORS: Record<number, string> = {}
const readColors = () => {
  const t = tokens('met', 'not-met', 'manual', 'cant', 'faint')
  COLORS = { [MET]: t.met, [NOT_MET]: t['not-met'], [MANUAL]: t.manual, [CANT]: t.cant, [FAINT]: t.faint }
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3)
const clamp = (v: number) => Math.min(1, Math.max(0, v))

export function startFooter({ reduced }: { reduced: boolean }) {
  const host = document.querySelector<HTMLElement>('[data-footer-mark]')
  if (!host || host.classList.contains('live')) return
  readColors()
  const canvas = document.createElement('canvas')
  host.append(canvas)
  host.classList.add('live')
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  let cols = 0
  let cell = 0
  let w = 0
  let h = 0
  let dpr = 1
  let states: Cell[] = []
  let tick = new Set<number>()
  let delays: number[] = []
  let built = reduced ? Infinity : 0 // ms since the build-in began
  let started = reduced
  let visible = false
  let raf = 0
  let last = 0
  const pulses = new Map<number, { t: number; swap: Cell | undefined }>()
  let nextPulse = 0

  function layout() {
    w = host!.clientWidth
    if (!w) return
    const target = w < 640 ? 22 : 30
    cols = Math.max(8, Math.floor((w + GAP) / (target + GAP)))
    cell = (w + GAP) / cols - GAP
    h = ROWS * (cell + GAP) - GAP
    dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
    host!.style.height = `${h}px`
    ;({ states, tick } = pattern(cols))
    // from the edges inward: the tick, in the middle, lands last
    delays = states.map((_, i) => {
      const c = i % cols
      const r = (i / cols) | 0
      const edge = Math.min(c, cols - 1 - c, r, ROWS - 1 - r) / ((ROWS - 1) / 2)
      return edge * 520 + hash(c + 11, r + 7) * 380
    })
    pulses.clear()
    draw()
  }

  function drawCell(i: number, scale: number, alpha: number, state: Cell) {
    const c = i % cols
    const r = (i / cols) | 0
    const size = cell * scale
    const x = c * (cell + GAP) + (cell - size) / 2
    const y = r * (cell + GAP) + (cell - size) / 2
    ctx!.globalAlpha = alpha
    // unfilled cells are fully transparent: no fill, no border
    if (state === FAINT || state === EMPTY) return
    if (state === CANT) {
      ctx!.strokeStyle = COLORS[state]!
      ctx!.lineWidth = 1.5
      ctx!.strokeRect(x + 0.75, y + 0.75, size - 1.5, size - 1.5)
    } else {
      ctx!.fillStyle = COLORS[state]!
      ctx!.fillRect(x, y, size, size)
    }
  }

  function draw() {
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx!.clearRect(0, 0, w, h)
    for (let i = 0; i < states.length; i++) {
      if (states[i] === EMPTY) continue
      const p = pulses.get(i)
      let scale = 1
      let alpha = 1
      if (built < 1500) {
        const t = ease(clamp((built - delays[i]!) / 650))
        scale = 0.4 + 0.6 * t
        alpha = t
      }
      if (p) {
        const t = p.t / 700
        const dip = Math.sin(Math.PI * t) // 0 -> 1 -> 0
        if (t > 0.5 && p.swap !== undefined) {
          states[i] = p.swap
          p.swap = undefined
        }
        scale *= 1 - 0.35 * dip
        alpha *= 1 - 0.6 * dip
      }
      if (alpha > 0.01) drawCell(i, scale, alpha, states[i]!)
    }
    ctx!.globalAlpha = 1
  }

  function frame(now: number) {
    raf = 0
    if (!visible) return
    const dt = Math.min(64, now - (last || now))
    last = now
    if (started) built += dt
    for (const [i, p] of pulses) {
      p.t += dt
      if (p.t >= 700) pulses.delete(i)
    }
    if (!reduced && built > 2200) {
      nextPulse -= dt
      if (nextPulse <= 0) {
        nextPulse = 450 + Math.random() * 700
        const i = (Math.random() * states.length) | 0
        if (states[i] !== EMPTY && !pulses.has(i)) {
          const swaps: Cell[] = [MANUAL, CANT, FAINT, NOT_MET, FAINT]
          const swap = !tick.has(i) && Math.random() < 0.5 ? swaps[(Math.random() * swaps.length) | 0] : undefined
          pulses.set(i, { t: 0, swap })
        }
      }
    }
    draw()
    // nothing left to animate in reduced motion
    if (!reduced || pulses.size) raf = requestAnimationFrame(frame)
  }

  const run = () => {
    if (!raf && visible && !document.hidden) {
      last = 0
      raf = requestAnimationFrame(frame)
    }
  }

  // another theme: read the tokens again and paint once (the running loop repaints anyway)
  document.addEventListener('schemechange', () => {
    readColors()
    draw()
  })

  layout()
  if (reduced) {
    new ResizeObserver(layout).observe(host)
    return
  }
  new ResizeObserver(() => {
    layout()
    run()
  }).observe(host)
  new IntersectionObserver(
    ([e]) => {
      visible = !!e?.isIntersecting
      if (visible) started = true
      run()
    },
    { threshold: 0.25 },
  ).observe(host)
  document.addEventListener('visibilitychange', run)
}
