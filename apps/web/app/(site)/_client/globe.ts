// The globe, on the page's dark band: land drawn as squares, and one square per scanned website, placed in the country
// its organisation is seated in. Drag (or arrow keys) to turn it; hover a site's square to read its result. It rises
// and settles as it scrolls in, and turns slowly on its own unless the visitor prefers reduced motion.
import { globeLand, siteData } from '../_data/index.ts'
import { tokens } from './theme.ts'

let SITE = ''
let ACCENT = ''
let LAND = ''
let SPHERE = ''
let EDGE = '' // SITE: a group where most sites miss no must-have, light on the dark band
const readColors = () => {
  const t = tokens('on-dark', 'not-met', 'globe-land', 'globe-sphere', 'globe-edge')
  SITE = t['on-dark']
  ACCENT = t['not-met']
  LAND = t['globe-land']
  SPHERE = t['globe-sphere']
  EDGE = t['globe-edge']
}
const RAD = Math.PI / 180

export function startGlobe({ reduced }: { reduced: boolean }) {
  const section = document.querySelector<HTMLElement>('[data-globe-section]')
  if (!section || 'started' in section.dataset) return
  section.dataset.started = ''
  const canvas = section.querySelector<HTMLCanvasElement>('[data-globe]')!
  const tip = section.querySelector<HTMLElement>('[data-globe-tip]')!
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  readColors()
  tip.setAttribute('aria-hidden', 'true')

  const land = globeLand()
  const light = window.matchMedia('(max-width: 720px)').matches
  // a phone draws every other land cell; every site is always drawn
  const cells: [number, number][] = []
  for (let i = 0; i + 1 < land.land.length; i += 2) {
    if (light && (i / 2) % 2 === 1) continue
    cells.push([land.land[i]! * RAD, land.land[i + 1]! * RAD])
  }
  const sites = siteData().globe
  const cellRad = land.step * RAD * (light ? 2 : 1)

  let W = 0
  let dpr = 1
  let R = 0
  let lambda = -12 * RAD // longitude facing the viewer: Europe
  let phi = 24 * RAD // latitude tilt
  let vel = 0
  let dragging = false
  let lastX = 0
  let lastY = 0
  let hovered = -1
  let visible = false
  let rise = 0
  let projected: { i: number; x: number; y: number; s: number }[] = [] // sites on the visible side, for hit tests

  function size() {
    dpr = Math.min(2, window.devicePixelRatio || 1)
    W = canvas.clientWidth
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(W * dpr)
  }

  function project(lat: number, lon: number) {
    const cl = Math.cos(lat)
    const dl = lon + lambda
    return {
      x: cl * Math.sin(dl),
      y: Math.cos(phi) * Math.sin(lat) - Math.sin(phi) * cl * Math.cos(dl),
      z: Math.sin(phi) * Math.sin(lat) + Math.cos(phi) * cl * Math.cos(dl),
    }
  }

  function draw() {
    const scale = 0.82 + rise * 0.18
    R = (W / 2 - 8) * scale
    const cx = W / 2
    const cy = W / 2
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx!.clearRect(0, 0, W, W)
    ctx!.save()
    ctx!.beginPath()
    ctx!.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2)
    ctx!.clip()
    // the sphere: a disc with a hairline edge
    ctx!.fillStyle = SPHERE
    ctx!.beginPath()
    ctx!.arc(cx, cy, R, 0, Math.PI * 2)
    ctx!.fill()
    ctx!.strokeStyle = EDGE
    ctx!.lineWidth = 1
    ctx!.stroke()
    // land squares, foreshortened toward the edge
    const s0 = R * cellRad * 0.8
    ctx!.fillStyle = LAND
    for (const [lat, lon] of cells) {
      const p = project(lat, lon)
      if (p.z <= 0.02) continue
      const s = s0 * (0.3 + 0.7 * p.z)
      ctx!.globalAlpha = 0.45 + 0.55 * p.z
      ctx!.fillRect(cx + p.x * R - s / 2, cy - p.y * R - s / 2, s, s)
    }
    ctx!.globalAlpha = 1
    // sites
    projected = []
    const ss = Math.max(5, R * 0.024)
    sites.forEach((site, i) => {
      const p = project(site.lat * RAD, site.lon * RAD)
      if (p.z <= 0.05) return
      // a dot grows with the number of sites it holds
      const s = ss * Math.min(2, Math.sqrt(site.sites / 3)) * (0.45 + 0.55 * p.z)
      const x = cx + p.x * R
      const y = cy - p.y * R
      projected.push({ i, x, y, s })
      ctx!.fillStyle = site.withMust * 2 > site.sites ? ACCENT : SITE
      ctx!.fillRect(x - s / 2, y - s / 2, s, s)
      if (i === hovered) {
        ctx!.strokeStyle = SITE
        ctx!.lineWidth = 2
        ctx!.strokeRect(x - s / 2 - 4, y - s / 2 - 4, s + 8, s + 8)
      }
    })
    ctx!.restore()
  }

  // ---- motion: inertia after a drag, a slow turn otherwise
  let last = 0
  function frame(now: number) {
    if (!visible) return
    const dt = Math.min(0.05, (now - (last || now)) / 1000)
    last = now
    if (!dragging) {
      if (Math.abs(vel) > 0.0005) {
        lambda += vel
        vel *= Math.pow(0.04, dt)
      } else if (!reduced && hovered < 0) lambda += 4 * RAD * dt
    }
    draw()
    requestAnimationFrame(frame)
  }

  // ---- scroll: the globe rises and settles as it enters the viewport
  function onScroll() {
    if (reduced) {
      rise = 1
      return
    }
    const r = canvas.getBoundingClientRect()
    const vh = window.innerHeight
    rise = 1 - Math.pow(1 - Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.75))), 3)
    if (!visible) draw()
  }

  // ---- drag to turn
  canvas.addEventListener('pointerdown', event => {
    dragging = true
    vel = 0
    lastX = event.clientX
    lastY = event.clientY
    canvas.setPointerCapture(event.pointerId)
    hideTip()
  })
  canvas.addEventListener('pointermove', event => {
    if (dragging) {
      const k = (Math.PI / R) * 0.9
      const dx = (event.clientX - lastX) * k
      lambda += dx
      phi = Math.max(-80 * RAD, Math.min(80 * RAD, phi + (event.clientY - lastY) * k))
      vel = dx
      lastX = event.clientX
      lastY = event.clientY
      if (reduced) draw()
      return
    }
    if (event.pointerType === 'touch') return
    const b = canvas.getBoundingClientRect()
    const x = event.clientX - b.left
    const y = event.clientY - b.top
    let best = -1
    let bestD = 12
    for (const p of projected) {
      const d = Math.hypot(p.x - x, p.y - y)
      if (d < bestD) {
        bestD = d
        best = p.i
      }
    }
    if (best !== hovered) {
      hovered = best
      if (best < 0) hideTip()
      else showTip(best)
      if (reduced) draw()
    }
  })
  const end = () => {
    dragging = false
  }
  canvas.addEventListener('pointerup', end)
  canvas.addEventListener('pointercancel', end)
  canvas.addEventListener('pointerleave', () => {
    hideTip()
    if (reduced) draw()
  })

  // ---- keyboard: arrow keys turn it
  canvas.addEventListener('keydown', event => {
    const step = 10 * RAD
    if (event.key === 'ArrowLeft') lambda += step
    else if (event.key === 'ArrowRight') lambda -= step
    else if (event.key === 'ArrowUp') phi = Math.min(80 * RAD, phi + step)
    else if (event.key === 'ArrowDown') phi = Math.max(-80 * RAD, phi - step)
    else return
    event.preventDefault()
    vel = 0
    draw()
  })

  // ---- the tooltip: the country or region, how many sites it holds and their figures (never one site's)
  function showTip(i: number) {
    const site = sites[i]
    const p = projected.find(q => q.i === i)
    if (!site || !p) return
    const el = (tag: string, cls: string, text: string) => {
      const n = document.createElement(tag)
      n.className = cls
      n.textContent = text
      return n
    }
    tip.replaceChildren(
      el('b', 'nm', `${site.label}: ${site.sites} sites`),
      el('span', 'pct', `median ${Math.round(site.median * 100)}% of checks met`),
      el('span', 'st', `${site.withMust} of ${site.sites} miss a must-have`),
    )
    // below the square, or above it when there is no room; always inside the canvas area
    tip.style.left = `${Math.max(0, Math.min(W - tip.offsetWidth, p.x - tip.offsetWidth / 2))}px`
    const h = tip.offsetHeight
    tip.style.top = `${Math.max(0, Math.min(W - h, p.y + 16 + h > W ? p.y - 16 - h : p.y + 16))}px`
    tip.classList.add('on')
  }
  function hideTip() {
    hovered = -1
    tip.classList.remove('on')
  }

  size()
  onScroll()
  draw()
  document.addEventListener('schemechange', () => {
    readColors()
    draw()
  })
  new ResizeObserver(() => {
    size()
    draw()
  }).observe(canvas)
  window.addEventListener('scroll', onScroll, { passive: true })
  new IntersectionObserver(([e]) => {
    const was = visible
    visible = !!e?.isIntersecting
    if (visible && !was) {
      last = 0
      requestAnimationFrame(frame)
    }
  }).observe(canvas)
}
