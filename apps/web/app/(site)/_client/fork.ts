// The fork: which site this is about, the four answers, and what each leads to. Reached as /fork#<scan link token>:
// the site and its must-haves not met come from that scan (GET /api/scans/status and /result, the token in a header).
// Nothing is stored here: the answer goes on to the waitlist in the fragment, or into an email the visitor sends.
import { go } from './transition.ts'

// ---------- the pictures: one small grid of check squares per answer (decorative) ----------
// '#' met, 'o' manual grey, '-' light grey, '.' pale dither, 'x' not met, 'k' cursor, 'a' arrow
const COLS = 15
const ROWS = 9
const NS = 'http://www.w3.org/2000/svg'
const KIND: Record<string, string> = { '#': 'm', o: 'g', '-': 'l', '.': 'd', x: 'x', k: 'k', a: 'a' }
type Put = (c: number, r: number, ch: string) => void
type Block = (x: number, y: number, w: number, h: number, ch: string) => void

function seeded(seed: number) {
  let s = seed
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}

const PICTURES: Record<string, (put: Put, block: Block) => void> = {
  // one site: one small grid
  mine(put, block) {
    block(4, 1, 7, 7, '#')
    put(6, 2, 'x')
    put(9, 5, 'x')
    put(8, 3, 'o')
    put(5, 4, 'o')
    put(7, 6, 'o')
  },
  // a client's: many small grids in a row, like a studio's portfolio
  client(put, block) {
    for (const y of [1, 5]) for (const x of [0, 4, 8, 12]) block(x, y, 3, 3, '#')
    put(10, 2, 'x')
    put(1, 6, 'o')
    put(5, 2, 'o')
    put(13, 7, 'x')
    put(9, 6, 'o')
    put(13, 1, 'o')
  },
  // a prospect's: a grid half lit, a cursor on the dark side
  prospect(put, block) {
    block(1, 1, 7, 7, '-')
    block(1, 1, 4, 7, '#')
    put(5, 2, 'o')
    put(5, 5, 'o')
    put(6, 4, 'o')
    put(5, 7, 'o')
    put(6, 7, 'x')
    put(3, 3, 'o')
    const cursor = [
      [7, 3],
      [7, 4],
      [8, 4],
      [7, 5],
      [8, 5],
      [9, 5],
      [7, 6],
      [8, 6],
      [9, 6],
      [10, 6],
      [7, 7],
      [8, 7],
      [9, 8],
    ] as const
    for (const [c, r] of cursor) put(c, r, 'k')
  },
  // built by someone else: a grid, a hand-off arrow, their grid
  'built-by-someone-else'(put, block) {
    block(0, 2, 4, 5, '#')
    put(1, 3, 'x')
    put(2, 5, 'o')
    for (let c = 5; c <= 9; c++) put(c, 4, 'a')
    put(8, 3, 'a')
    put(8, 5, 'a')
    block(11, 2, 4, 5, '-')
    put(12, 3, 'o')
    put(13, 5, 'o')
    put(14, 2, 'o')
  },
  // before a choice: the dither alone
  idle() {},
  // the frame of a site we have no screenshot of: a drawn field, no imagery
  field(put) {
    const r = seeded(7)
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const v = r()
        if (v < 0.38) put(x, y, '.')
        else if (v < 0.52) put(x, y, '-')
        else if (v < 0.56) put(x, y, 'o')
      }
  },
}

function cellsOf(kind: string) {
  const g = Array.from({ length: ROWS }, () => Array<string>(COLS).fill(' '))
  const put: Put = (c, r, ch) => {
    if (c >= 0 && c < COLS && r >= 0 && r < ROWS) g[r]![c] = ch
  }
  const block: Block = (x, y, w, h, ch) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, ch)
  }
  PICTURES[kind]?.(put, block)
  if (kind !== 'field') {
    const rand = seeded(kind.length * 97 + 11)
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const edge = Math.max(Math.abs(c - 7) / 7, Math.abs(r - 4) / 4)
        if (g[r]![c] === ' ' && rand() < 0.07 + 0.22 * edge * edge) g[r]![c] = '.'
      }
  }
  const out: { c: number; r: number; k: string }[] = []
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r]![c] !== ' ') out.push({ c, r, k: KIND[g[r]![c]!]! })
  return out
}

function picture(kind: string, slice = false) {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${COLS} ${ROWS}`)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  if (slice) svg.setAttribute('preserveAspectRatio', 'xMidYMid slice')
  for (const { c, r, k } of cellsOf(kind)) {
    const q = document.createElementNS(NS, 'rect')
    q.setAttribute('x', String(c))
    q.setAttribute('y', String(r))
    q.setAttribute('width', '0.84')
    q.setAttribute('height', '0.84')
    q.setAttribute('class', `fk-s fk-s-${k}`)
    q.style.setProperty('--c', String(c))
    svg.append(q)
  }
  return svg
}

/** A scan link's token, as the result page puts it in the fragment. */
const TOKEN = /^[A-Za-z0-9_-]{32}$/

/** What the scan says about the site: its address and, once done, its must-haves not met; undefined for no scan. */
async function scanOf(token: string): Promise<{ url: string; state: string; must?: number } | undefined> {
  const headers = { authorization: `Bearer ${token}` }
  const status = await fetch('/api/scans/status', { headers })
  if (!status.ok) return undefined
  const view = (await status.json()) as { state: string; url: string }
  if (view.state !== 'done') return { url: view.url, state: view.state }
  const result = await fetch('/api/scans/result', { headers })
  if (result.status !== 200) return { url: view.url, state: view.state }
  const body = (await result.json()) as { summary: { must_not_met: number } }
  return { url: view.url, state: 'done', must: body.summary.must_not_met }
}

export function startFork({ reduced }: { reduced: boolean }) {
  const form = document.querySelector<HTMLFormElement>('[data-fork]')
  // once per page (React runs effects twice in development)
  if (!form || 'started' in form.dataset) return
  form.dataset.started = ''
  const $ = <T extends Element = HTMLElement>(selector: string) => form.querySelector<T>(selector)!
  const compact = matchMedia('(max-width: 720px)')
  for (const slot of form.querySelectorAll<HTMLElement>('[data-pic]')) slot.append(picture(slot.dataset.pic ?? 'idle'))

  const urlField = $('[data-url-field]')
  const urlInput = $<HTMLInputElement>('[data-url-input]')
  const token = TOKEN.test(location.hash.slice(1)) ? location.hash.slice(1) : undefined
  let site: URL | undefined
  const back = $<HTMLAnchorElement>('[data-back]')
  if (token) {
    back.href = `/scan#${token}`
    back.hidden = false
  }

  void (token ? scanOf(token).catch(() => undefined) : Promise.resolve(undefined)).then(scan => {
    if (!scan) return
    site = new URL(scan.url)
    urlField.hidden = true
    $('[data-site-url]').textContent = site.host.replace(/^www\./, '') + (site.pathname === '/' ? '' : site.pathname.replace(/\/$/, ''))
    $('[data-frame-host]').textContent = site.host.replace(/^www\./, '')
    $('[data-shot]').replaceChildren(picture('field', true))
    const sum = $('[data-site-sum]')
    if (scan.must !== undefined) {
      const n = scan.must
      sum.replaceChildren(
        ...Array.from({ length: n }, () => Object.assign(document.createElement('i'), { className: 'fk-dot' })),
        Object.assign(document.createElement('span'), {
          textContent: n === 0 ? 'No must-have missed in this scan' : `${n} must-have${n === 1 ? '' : 's'} not met in this scan`,
        }),
      )
    } else
      sum.replaceChildren(
        Object.assign(document.createElement('span'), {
          textContent: scan.state === 'failed' ? 'The scan stopped before it finished' : 'The scan is still running',
        }),
      )
    $('[data-site]').hidden = false
    show(currentAnswer(), false)
  })

  const radios = [...form.querySelectorAll<HTMLInputElement>('input[name="site"]')]
  const currentAnswer = () => radios.find(r => r.checked)?.value ?? ''
  const join = $<HTMLButtonElement>('[data-join]')
  const label = $('[data-join-label]')
  const share = $<HTMLAnchorElement>('[data-share]')
  const hint = $('[data-hint]')
  const answers = [...form.querySelectorAll<HTMLElement>('[data-answer]')]
  const stage = $('[data-stage]')
  const panel = $('[data-next]')

  stage.append(picture('idle'))

  let layer: HTMLElement | null = null
  let flight: Animation[] = []

  function settle() {
    for (const a of flight) a.cancel()
    flight = []
    layer?.remove()
    layer = null
    stage.classList.remove('fk-flying')
  }

  // the chosen tile's squares fly to the same squares in the next-step picture
  function fly(from: Element, to: Element) {
    const a = [...from.children]
    const b = [...to.children]
    const x0 = window.scrollX
    const y0 = window.scrollY
    const flying = Object.assign(document.createElement('div'), { className: 'fk-fly' })
    flying.setAttribute('aria-hidden', 'true')
    layer = flying
    let done = 0
    a.forEach((el, i) => {
      const target = b[i]
      if (!target) return
      const p = el.getBoundingClientRect()
      const q = target.getBoundingClientRect()
      const sq = document.createElement('i')
      sq.className = el.getAttribute('class') ?? ''
      Object.assign(sq.style, { left: `${p.left + x0}px`, top: `${p.top + y0}px`, width: `${p.width}px`, height: `${p.height}px` })
      flying.append(sq)
      const dx = q.left - p.left
      const dy = q.top - p.top
      const sx = q.width / p.width
      const sy = q.height / p.height
      const wob = ((i * 37) % 11) - 5
      const anim = sq.animate(
        [
          { transform: 'translate(0, 0) scale(1)', opacity: 1 },
          { transform: `translate(${dx * 0.5 + wob * 6}px, ${dy * 0.5 - 18}px) scale(${(1 + sx) / 2})`, opacity: 0.9, offset: 0.55 },
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 1 },
        ],
        { duration: 520, delay: ((a.length - i) % 12) * 16 + (i % 7) * 10, easing: 'cubic-bezier(0.65, 0, 0.2, 1)', fill: 'both' },
      )
      flight.push(anim)
      anim.finished.then(
        () => {
          if (++done === a.length) settle()
        },
        () => undefined,
      )
    })
    document.body.append(flying)
  }

  function show(value: string, animate: boolean) {
    hint.hidden = Boolean(value)
    for (const a of answers) a.hidden = a.dataset.answer !== value
    const other = value === 'built-by-someone-else'
    // the email carries the report's own link: without a scan there is nothing to send
    share.hidden = !other || !token
    join.classList.toggle('btn-primary', !other)
    join.classList.toggle('btn-ghost', other)
    label.textContent = other ? 'Join the waitlist anyway' : 'Join the waitlist'
    join.disabled = !value
    if (other && token) {
      const link = `${location.origin}/scan#${token}`
      share.href = `mailto:?subject=${encodeURIComponent('A report for our website')}&body=${encodeURIComponent(`Here is the report on our site: ${link}`)}`
    }

    settle()
    const next = picture(value || 'idle')
    stage.replaceChildren(next)
    if (!value || !animate || reduced) return
    const tile = form!.querySelector(`[data-pic="${value}"] svg`)
    if (compact.matches || !tile) {
      // the tiles are far from the panel on a phone: bring it up and let its squares appear
      stage.classList.remove('fk-pop')
      void stage.offsetWidth
      stage.classList.add('fk-pop')
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      return
    }
    stage.classList.add('fk-flying')
    fly(tile, next)
    const r = panel.getBoundingClientRect()
    if (r.bottom > window.innerHeight) panel.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }

  for (const r of radios) r.addEventListener('change', () => show(r.value, true))
  show(currentAnswer(), false)

  // with script, the answer and the site go on in the fragment (in no request log) through the page transition
  form.addEventListener('submit', event => {
    if (!form.checkValidity()) return
    event.preventDefault()
    const next = new URLSearchParams()
    const url = site?.href ?? urlInput.value.trim()
    if (url) next.set('url', url)
    if (currentAnswer()) next.set('site', currentAnswer())
    go(`/waitlist#${next}`, { from: join })
  })
}
