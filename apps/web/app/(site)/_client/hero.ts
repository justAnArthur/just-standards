// The hero: a field of check squares that builds in on load (the intro), keeps re-checking and drifting while you read
// (idle), and on scroll collapses into one square that becomes a glyph in the next headline (the transition). Each
// square is one real finding of one of the scanned sites in scans.json: its check and its state.
// The data comes through _data/index.ts, checked against its schema here too; a square never says which site it is from.
import { siteData } from '../_data/index.ts'

const { cloud } = siteData()

type State = 'met' | 'not_met' | 'manual' | 'couldnt_measure'
const STATES: State[] = ['met', 'not_met', 'manual', 'couldnt_measure']
// colours come from the theme's tokens; read again when the theme changes
const TOKENS: Record<State, string> = { met: '--met', not_met: '--not-met', manual: '--manual', couldnt_measure: '--cant' }
const COLORS: Partial<Record<State, string>> = {}
let INK = ''
function readColors() {
  const cs = getComputedStyle(document.documentElement)
  for (const state of STATES) {
    const v = cs.getPropertyValue(TOKENS[state]).trim()
    if (v) COLORS[state] = v
  }
  INK = cs.getPropertyValue('--ink').trim()
}
const STATE_WORDS: Record<State, string> = { met: 'met', not_met: 'not met', manual: 'needs a manual review', couldnt_measure: "couldn't measure" }
const AREA_WORDS: Record<string, string> = { lawful: 'Lawful', found: 'Found', fast: 'Fast', safe: 'Safe', usable: 'Usable', trustworthy: 'Trustworthy' }
const SEVERITY_WORDS: Record<string, string> = { must: 'must-have', should: 'should-have', nice: 'nice to have' }
const SCRUB_PX = 900 // scroll distance the transition is spread over

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const span = (p: number, a: number, b: number) => clamp((p - a) / (b - a))
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

// deterministic noise, so the field has the same shape on every load
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
const noise = (x: number, y: number) => {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), u), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v)
}

/** One real finding of one of the scanned sites: its check (index into cloud.items) and its state; never which site. */
interface Finding {
  item: number
  state: State
}
interface Square {
  x: number
  y: number
  size: number
  finding: number
  appear: number
  slot: number
  delay: number
  pulse: { t0: number; to: number } | null
  hop: { t0: number; x: number; y: number } | null
}

export function startHero({ reduced }: { reduced: boolean }) {
  const hero = document.querySelector<HTMLElement>('[data-hero]')
  if (!hero || 'started' in hero.dataset) return
  hero.dataset.started = ''
  const findings: Finding[] = []
  for (let k = 0; k + 1 < cloud.squares.length; k += 2) findings.push({ item: cloud.squares[k]!, state: STATES[cloud.squares[k + 1]!]! })
  if (!findings.length) return

  readColors()
  const pin = hero.querySelector<HTMLElement>('.hero-pin')!
  const canvas = hero.querySelector<HTMLCanvasElement>('[data-field]')!
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const copy = hero.querySelector<HTMLElement>('[data-hero-copy]')!
  const h1 = hero.querySelector<HTMLElement>('h1')!
  const fades = [...hero.querySelectorAll<HTMLElement>('[data-fade]')]
  const second = hero.querySelector<HTMLElement>('[data-second]')!
  const glyphEl = hero.querySelector<HTMLElement>('[data-glyph]')!
  const note = hero.querySelector<HTMLElement>('[data-field-note]')!
  const tip = hero.querySelector<HTMLElement>('[data-tip]')!
  const nav = document.querySelector<HTMLElement>('[data-nav]')
  tip.setAttribute('aria-hidden', 'true')

  let W = 0
  let H = 0
  let dpr = 1
  let cell = 36
  let gap = 2
  let squares: Square[] = []
  let spare: { x: number; y: number }[] = [] // free cells next to the cloud, where drifting squares can land
  let block = { cols: 1, rows: 1, w: 1, h: 1 } // the packed block the cloud gathers into
  let glyph = { cx: 0, cy: 0, size: 1 }
  let introStart = 0
  let introDone = reduced
  let introRunning = false
  let progress = 0 // what is drawn; it eases toward the scroll position
  let target = 0
  let hover = -1
  let visible = true
  let lastFrame = 0
  let lastPulse = 0
  let lastDrift = 0
  let rnd = 7
  const random = () => (rnd = (rnd * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const stateOf = (s: Square) => findings[s.finding]!.state

  // ---- layout: a ragged cloud of small squares, thickest at the top and bottom edges
  function layout() {
    dpr = Math.min(2, window.devicePixelRatio || 1)
    W = pin.clientWidth
    H = pin.clientHeight
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    cell = W >= 1100 ? 36 : W >= 720 ? 30 : 22
    gap = W >= 720 ? 2 : 1.5
    const cols = Math.ceil(W / cell)
    const rows = Math.ceil(H / cell)
    const ox = (W - cols * cell) / 2
    const oy = (H - rows * cell) / 2
    const p = pin.getBoundingClientRect()
    // the cloud runs under the header; only the copy and the legend stay clear
    const keepOut = [copy, note].map(el => {
      const r = el.getBoundingClientRect()
      return { x0: r.left - p.left - 20, y0: r.top - p.top - 20, x1: r.right - p.left + 20, y1: r.bottom - p.top + 12 }
    })
    const cand: { x: number; y: number; score: number; edge: number }[] = []
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const x = ox + c * cell
        const y = oy + r * cell
        if (keepOut.some(k => x + cell > k.x0 && x < k.x1 && y + cell > k.y0 && y < k.y1)) continue
        const edge = Math.min(r, rows - 1 - r) / rows // 0 at the edges, 0.5 in the middle
        const score = noise(c * 0.13 + 3.1, r * 0.2 + 7.7) * 1.2 + noise(c * 0.45 + 11, r * 0.45) * 0.45 - edge * 2.6
        cand.push({ x, y, score, edge })
      }
    cand.sort((a, b) => b.score - a.score)
    const n = Math.round(cand.length * 0.42)
    // square k is real finding k: the field shows the scans in order, wrapping only past the last one
    squares = cand.slice(0, n).map((c, i) => ({
      x: c.x + gap / 2,
      y: c.y + gap / 2,
      size: cell - gap,
      finding: i % findings.length,
      appear: c.edge * 2 + hash(i, 4.2) * 0.25,
      slot: 0,
      delay: 0,
      pulse: null,
      hop: null,
    }))
    spare = cand.slice(n, Math.round(cand.length * 0.6)).map(c => ({ x: c.x + gap / 2, y: c.y + gap / 2 }))
    const maxAppear = Math.max(...squares.map(s => s.appear), 1e-6)
    squares.forEach(s => (s.appear /= maxAppear))
    packBlock()
    measureGlyph()
    draw()
  }

  // The block is a packed grid of the same squares at the same size. Rows are filled top to bottom in the cloud's own
  // order, so squares travel the shortest way without crossing much.
  function packBlock() {
    const cols = Math.ceil(Math.sqrt(squares.length))
    const rows = Math.ceil(squares.length / cols)
    block = { cols, rows, w: cols * cell, h: rows * cell }
    const order = squares.map((_, i) => i).sort((a, b) => squares[a]!.y - squares[b]!.y || squares[a]!.x - squares[b]!.x)
    order.forEach((i, rank) => (squares[i]!.slot = rank))
    squares.forEach((s, i) => {
      const dist = Math.hypot(s.x - W / 2, s.y - H / 2) / Math.hypot(W / 2, H / 2)
      s.delay = dist * 0.09 + hash(i, 9.3) * 0.04
    })
  }
  function measureGlyph() {
    const r = glyphEl.getBoundingClientRect()
    const p = pin.getBoundingClientRect()
    if (r.width) glyph = { cx: r.left - p.left + r.width / 2, cy: r.top - p.top + r.height / 2, size: r.width }
  }

  function drawSquare(state: State, x: number, y: number, size: number) {
    if (size <= 0.2) return
    if (state === 'couldnt_measure') {
      const lw = Math.max(1, size * 0.1)
      ctx!.strokeStyle = COLORS[state] ?? INK
      ctx!.lineWidth = lw
      ctx!.strokeRect(x + lw / 2, y + lw / 2, size - lw, size - lw)
    } else {
      ctx!.fillStyle = COLORS[state] ?? INK
      ctx!.fillRect(x, y, size, size)
    }
  }

  // ---- one frame of the field: intro, idle and the gather all end up here
  function draw(now = performance.now()) {
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx!.clearRect(0, 0, W, H)
    const p = progress
    const introT = introDone ? 99 : (now - introStart) / 1000
    // the group transform: all squares scale together about the block centre, then travel to the glyph
    const e = easeInOut(span(p, 0.46, 0.8))
    const gs = lerp(1, glyph.size / Math.max(block.w, block.h), e)
    const gx = lerp(W / 2, glyph.cx, e)
    const gy = lerp(H / 2, glyph.cy, e)
    squares.forEach((s, i) => {
      let alpha = 1
      let k = 1
      let state = stateOf(s)
      let sx = s.x
      let sy = s.y
      if (introT < 99) {
        const t = easeOut(clamp((introT - 0.05 - s.appear * 0.62) / 0.7))
        alpha = t
        k = 0.4 + 0.6 * t
      }
      if (s.pulse) {
        const t = (now - s.pulse.t0) / 900
        if (t >= 1) {
          s.finding = s.pulse.to
          s.pulse = null
          state = stateOf(s)
        } else {
          k *= 1 - 0.16 * Math.sin(Math.PI * t)
          if (t >= 0.5) state = findings[s.pulse.to]!.state
        }
      }
      if (s.hop) {
        const t = (now - s.hop.t0) / 1500
        if (t >= 1) {
          s.x = s.hop.x
          s.y = s.hop.y
          s.hop = null
          sx = s.x
          sy = s.y
        } else {
          const m = easeInOut(t)
          sx = lerp(s.x, s.hop.x, m)
          sy = lerp(s.y, s.hop.y, m)
        }
      }
      let size = s.size * k
      let x = sx + (s.size - size) / 2
      let y = sy + (s.size - size) / 2
      if (p > 0) {
        // fly at its own size along an eased path into its slot in the block
        const fly = easeInOut(span(p, 0.03 + s.delay, 0.36 + s.delay))
        const col = s.slot % block.cols
        const row = Math.floor(s.slot / block.cols)
        const bx = W / 2 - block.w / 2 + col * cell + gap / 2
        const by = H / 2 - block.h / 2 + row * cell + gap / 2
        const tx = gx + (bx + s.size / 2 - W / 2) * gs
        const ty = gy + (by + s.size / 2 - H / 2) * gs
        const cx = lerp(sx + s.size / 2, tx, fly)
        const cy = lerp(sy + s.size / 2, ty, fly)
        size = lerp(size, s.size * gs, fly)
        x = cx - size / 2
        y = cy - size / 2
      }
      if (alpha < 1) ctx!.globalAlpha = alpha
      drawSquare(state, x, y, size)
      if (alpha < 1) ctx!.globalAlpha = 1
      if (i === hover && p === 0) {
        ctx!.strokeStyle = INK
        ctx!.lineWidth = 1.5
        ctx!.strokeRect(x - 3, y - 3, size + 6, size + 6)
      }
    })
  }

  // ---- intro: the cloud builds from the edges inward while the words glide into place
  const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
  function intro() {
    const words = [...h1.querySelectorAll<HTMLElement>('.w')]
    words.forEach((w, i) => {
      const dx = (hash(i, 1.7) - 0.5) * 70
      const dy = (hash(i, 5.1) - 0.5) * 36
      w.animate(
        [
          { opacity: 0, transform: `translate(${dx}px, ${dy + 14}px) scale(0.86)` },
          { opacity: 1, transform: 'none' },
        ],
        {
          duration: 950,
          delay: 140 + i * 75,
          easing: EASE_OUT,
          fill: 'backwards',
        },
      )
    })
    fades.forEach((el, i) =>
      el.animate(
        [
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'none' },
        ],
        {
          duration: 650,
          delay: 700 + i * 90,
          easing: EASE_OUT,
          fill: 'backwards',
        },
      ),
    )
    for (const [el, d] of [
      [nav, 800],
      [note, 950],
    ] as const)
      el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: d, fill: 'backwards' })
    introStart = performance.now()
    introRunning = true
  }

  // ---- the frame loop: idle re-checks and drift, the intro and the eased scroll progress
  function pickIdle(now: number) {
    if (now - lastPulse > 140) {
      lastPulse = now
      const s = squares[Math.floor(random() * squares.length)]
      // a re-check: mostly the same finding again, sometimes another real one from the scans
      if (s && !s.pulse) s.pulse = { t0: now, to: random() < 0.7 ? s.finding : Math.floor(random() * findings.length) }
    }
    if (now - lastDrift > 450 && spare.length) {
      lastDrift = now
      const s = squares[Math.floor(random() * squares.length)]
      const j = Math.floor(random() * spare.length)
      const to = spare[j]!
      // land near where it was, so the cloud drifts instead of jumping
      if (s && !s.hop && Math.hypot(to.x - s.x, to.y - s.y) < cell * 3) {
        spare[j] = { x: s.x, y: s.y }
        s.hop = { t0: now, x: to.x, y: to.y }
      }
    }
  }

  function frame(now: number) {
    requestAnimationFrame(frame)
    const dt = Math.min(0.1, (now - lastFrame) / 1000 || 0.016)
    lastFrame = now
    if (!visible || document.hidden) return
    let dirty = false
    if (introRunning && now - introStart > 1500) {
      introRunning = false
      introDone = true
    }
    if (introRunning) dirty = true
    if (progress !== target) {
      // frame-rate independent: about 0.1 of the gap per frame at 60 fps
      progress += (target - progress) * (1 - Math.exp(-dt * 6.3))
      if (Math.abs(target - progress) < 0.0005) progress = target
      applyProgress()
      dirty = false
    }
    if (introDone && target === 0 && progress === 0) pickIdle(now)
    if (dirty || squares.some(s => s.pulse || s.hop)) draw(now)
  }

  // ---- transition: the page applies the eased progress while the hero is pinned
  const secondWords = [...second.querySelectorAll<HTMLElement>('.w')]
  const lines = [...h1.querySelectorAll<HTMLElement>('.line')]
  function applyProgress() {
    const p = progress
    if (lines[0]) lines[0].style.opacity = String(1 - easeOut(span(p, 0, 0.14)))
    if (lines[1]) lines[1].style.opacity = String(1 - easeOut(span(p, 0.03, 0.17)))
    const f = 1 - easeOut(span(p, 0, 0.12))
    fades.forEach(el => (el.style.opacity = String(f)))
    // the form leaves the tab order once it has faded; the heading stays for screen readers
    fades.forEach(el => (el.style.visibility = p > 0.18 ? 'hidden' : ''))
    note.style.opacity = String(f)
    if (nav) nav.style.opacity = String(1 - span(p, 0, 0.08) + span(p, 0.9, 1))
    second.style.visibility = p > 0.64 ? 'visible' : 'hidden'
    secondWords.forEach((w, i) => {
      const t = easeOut(span(p, 0.66 + i * 0.03, 0.9 + i * 0.01))
      w.style.opacity = String(t)
      w.style.transform = `translateY(${(1 - t) * 0.22}em) scale(${0.9 + t * 0.1})`
    })
    if (p > 0) hideTip()
    draw()
  }

  function onScroll() {
    target = clamp(-hero!.getBoundingClientRect().top / SCRUB_PX)
  }

  // ---- hover a square to read its check, where it was read and how it stood
  function hideTip() {
    hover = -1
    tip.classList.remove('on')
  }
  pin.addEventListener('pointermove', event => {
    if (!introDone || progress > 0 || event.pointerType === 'touch') return
    const b = pin.getBoundingClientRect()
    const x = event.clientX - b.left
    const y = event.clientY - b.top
    const i = squares.findIndex(s => !s.hop && x >= s.x && x <= s.x + s.size && y >= s.y && y <= s.y + s.size)
    if (i === hover) return
    hover = i
    if (i < 0) return hideTip()
    const s = squares[i]!
    const finding = findings[s.finding]!
    const item = cloud.items[finding.item]
    if (!item) return hideTip()
    const title = document.createElement('b')
    title.textContent = item.title
    const st = document.createElement('span')
    st.className = 'st'
    // the check's figures across the scanned sites, never one site's
    const measured = item.met + item.not_met + item.manual + item.couldnt_measure
    st.textContent = `${AREA_WORDS[item.area] ?? item.area} · ${SEVERITY_WORDS[item.severity] ?? item.severity} · ${STATE_WORDS[finding.state]} here; met on ${item.met} of ${measured} sites`
    tip.replaceChildren(title, st)
    tip.style.left = `${Math.min(W - 316, Math.max(16, s.x + s.size / 2 - 150))}px`
    tip.style.top = s.y > H / 2 ? `${s.y - 10 - 60}px` : `${s.y + s.size + 10}px`
    tip.classList.add('on')
  })
  pin.addEventListener('pointerleave', hideTip)

  // ---- keyboard: moving focus into the form brings the hero back to its start
  copy.addEventListener('focusin', () => {
    if (progress > 0) window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  })

  new IntersectionObserver(([e]) => (visible = !!e?.isIntersecting)).observe(pin)
  document.addEventListener('schemechange', () => {
    readColors()
    draw()
  })

  if (reduced) {
    // the final frame, without motion: the field as it stands and the glyph drawn in place
    layout()
    glyphEl.append(glyphSvg())
    new ResizeObserver(() => layout()).observe(pin)
    return
  }
  hero.classList.add('scrub')
  pin.append(second)
  layout()
  new ResizeObserver(() => {
    layout()
    applyProgress()
  }).observe(pin)
  intro()
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
  progress = target // a reload in the middle of the page starts where the page is
  applyProgress()
  requestAnimationFrame(frame)

  function glyphSvg() {
    const ns = 'http://www.w3.org/2000/svg'
    const cols = Math.ceil(Math.sqrt(squares.length * 1.15))
    const rows = Math.ceil(squares.length / cols)
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', `0 0 ${cols} ${rows}`)
    svg.setAttribute('aria-hidden', 'true')
    squares.forEach((s, i) => {
      const state = stateOf(s)
      const r = document.createElementNS(ns, 'rect')
      r.setAttribute('x', String((i % cols) + 0.06))
      r.setAttribute('y', String(Math.floor(i / cols) + 0.06))
      r.setAttribute('width', '0.88')
      r.setAttribute('height', '0.88')
      r.style.fill = state === 'couldnt_measure' ? 'none' : `var(${TOKENS[state]}, var(--accent))`
      if (state === 'couldnt_measure') {
        r.style.stroke = `var(${TOKENS[state]})`
        r.setAttribute('stroke-width', '0.12')
      }
      svg.append(r)
    })
    return svg
  }
}
