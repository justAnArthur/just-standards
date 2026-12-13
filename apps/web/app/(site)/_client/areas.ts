// The six areas: the list in the page becomes a tab list with one demo at a time. Arrow keys, Home and End move between
// tabs. Until the section is in view nothing plays; then the demos advance on their own, until the person touches the
// tabs. Hover or focus pauses them, and with reduced motion they never advance and show their final state. The demos
// play on a made-up site; the check lists beside them are real scans and stay as they are.

const flip = (el: Element, on: boolean) => el.setAttribute('aria-checked', String(on))
const isOn = (el: Element) => el.getAttribute('aria-checked') === 'true'

interface Demo {
  reset: () => void
  intro?: (force: boolean) => void
  stop?: () => void
}

function createDemo(panel: HTMLElement, reduced: boolean, touched: () => boolean) {
  const stage = panel.querySelector<HTMLElement>('.ax-stage')!
  const q = <E extends HTMLElement = HTMLElement>(s: string) => stage.querySelector<E>(s)!
  const qa = <E extends HTMLElement = HTMLElement>(s: string) => [...stage.querySelectorAll<E>(s)]
  const on = (act: string, fn: (button: HTMLElement) => void) =>
    stage.querySelectorAll<HTMLElement>(`[data-act="${act}"]`).forEach(b => b.addEventListener('click', () => fn(b)))
  const timers: ReturnType<typeof setTimeout>[] = []
  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms))
  const stop = () => timers.splice(0).forEach(clearTimeout)

  const kinds: Record<string, () => Demo> = {
    lawful: () => {
      const st = { choice: '' as '' | 'reject' | 'accept', imprint: false }
      const banner = q('.ax-banner')
      const imp = q('.ax-imprint')
      const render = () => {
        stage.dataset.s = st.choice
        banner.hidden = !!st.choice
        q('.ax-net-t').textContent = { '': 'Nothing tracks yet', reject: 'Rejected, nothing tracks', accept: 'Accepted, analytics loaded' }[st.choice]
        q('.ax-net-n').textContent = st.choice === 'accept' ? '3 requests' : '0 requests'
        imp.hidden = !st.imprint
        flip(q('[data-act="imprint"]'), st.imprint)
      }
      on('reject', () => ((st.choice = 'reject'), render()))
      on('accept', () => ((st.choice = 'accept'), render()))
      on('imprint', () => ((st.imprint = !st.imprint), render()))
      return { reset: () => (Object.assign(st, { choice: '', imprint: false }), render()) }
    },

    found: () => {
      const st = { view: 'search', card: true, crawl: true }
      const render = () => {
        qa('.ax-view').forEach(v => (v.hidden = v.dataset.view !== st.view))
        qa('[data-act="view"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === st.view)))
        q('.ax-httl').textContent = st.card ? 'Example Studio: websites for local shops' : 'Home'
        const ans = q('.ax-ans')
        ans.toggleAttribute('data-off', !st.crawl)
        const text = q('.ax-ans-t')
        if (st.crawl) {
          const mark = document.createElement('mark')
          mark.textContent = 'Example Studio'
          text.replaceChildren(mark, ' builds shop websites in Bratislava.')
        } else text.replaceChildren('Several agencies in Bratislava build shop websites.')
        flip(q('[data-act="card"]'), st.card)
        flip(q('[data-act="crawl"]'), st.crawl)
      }
      on('view', b => ((st.view = b.dataset.v ?? 'search'), render()))
      on('card', () => ((st.card = !st.card), render()))
      on('crawl', () => ((st.crawl = !st.crawl), render()))
      return { reset: () => (Object.assign(st, { view: 'search', card: true, crawl: true }), render()) }
    },

    fast: () => {
      const st = { video: false }
      const BUDGET = 1.5
      const MAX = 2.4
      const fill = q('.ax-fill')
      const over = q('.ax-over')
      const mb = q('.ax-mb')
      over.style.left = `${(BUDGET / MAX) * 100}%`
      let raf = 0
      const total = () => (st.video ? 2.1 : 0.9)
      const paint = (t: number, animate: boolean) => {
        cancelAnimationFrame(raf)
        fill.style.width = `${(Math.min(t, BUDGET) / MAX) * 100}%`
        over.style.width = `${(Math.max(t - BUDGET, 0) / MAX) * 100}%`
        if (!animate || reduced) {
          mb.textContent = `${t.toFixed(1)} MB`
          return
        }
        const t0 = performance.now()
        const tick = (now: number) => {
          const p = Math.min((now - t0) / 900, 1)
          mb.textContent = `${(t * (1 - (1 - p) ** 3)).toFixed(1)} MB`
          if (p < 1) raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
      }
      const render = (animate: boolean) => {
        const t = total()
        stage.dataset.s = st.video ? 'video' : ''
        q('.ax-big span').textContent = `of the ${BUDGET} MB budget`
        q('.ax-vt').textContent = st.video ? '1.2 MB' : 'none'
        q('.ax-verdict').textContent = st.video ? `${(t - BUDGET).toFixed(1)} MB over the budget` : 'Under budget'
        flip(q('[data-act="video"]'), st.video)
        paint(t, animate)
      }
      on('video', () => ((st.video = !st.video), render(true)))
      return {
        reset: () => {
          st.video = false
          fill.style.transition = over.style.transition = 'none'
          fill.style.width = over.style.width = '0'
          void fill.offsetWidth
          fill.style.transition = over.style.transition = ''
          render(true)
        },
        stop: () => cancelAnimationFrame(raf),
      }
    },

    safe: () => {
      const chips = qa('.ax-chip')
      const info: [string, string][] = [
        ['Strict-Transport-Security', 'Tells browsers to use HTTPS only, so a downgrade attack has nothing to grab.'],
        ['X-Content-Type-Options', "Stops the browser guessing file types, so an upload can't pass as a script."],
        ['Referrer-Policy', 'Limits which page address is sent to other sites when someone follows a link.'],
        ['Content-Security-Policy', "Lists where scripts may load from, so injected code can't run."],
      ]
      const show = (i: number) => {
        q('.ax-dn').textContent = `${info[i]![0]} · ${isOn(chips[i]!) ? 'on' : 'off'}`
        q('.ax-dd').textContent = info[i]![1]
      }
      const render = () =>
        chips.forEach(c => {
          const sq = c.querySelector('.sq')
          if (sq) sq.className = `sq ${isOn(c) ? 'sq-met' : 'sq-not_met'}`
        })
      chips.forEach((c, i) => {
        c.addEventListener('pointerenter', () => show(i))
        c.addEventListener('focus', () => show(i))
        c.addEventListener('click', () => (flip(c, !isOn(c)), render(), show(i)))
      })
      return { reset: () => (chips.forEach((c, i) => flip(c, i !== 3)), render(), show(3)) }
    },

    usable: () => {
      const card = q('.ax-kb')
      const stops = qa('.ax-f')
      const names = ['the skip link', 'Work', 'About', 'Contact', 'the e-mail field', 'Send']
      let cur = -1
      const render = () => {
        stops.forEach((el, i) => el.classList.toggle('is-on', i === cur))
        q('.ax-focus-s').textContent = cur < 0 ? 'Focus: nothing yet' : `Focus: ${names[cur]}`
        card.dataset.ring = isOn(q('[data-act="ring"]')) ? 'on' : 'off'
      }
      const goTo = (i: number) => ((cur = i), render())
      stops.forEach((el, i) => {
        el.addEventListener('focus', () => goTo(i))
        el.addEventListener('click', () => (el.focus(), goTo(i)))
      })
      on('tab', () => goTo((cur + 1) % stops.length))
      on('ring', b => (flip(b, !isOn(b)), render()))
      return {
        reset: () => ((cur = -1), flip(q('[data-act="ring"]'), true), render()),
        // the intro: a person tabbing through, until a real hand takes over
        intro: (force: boolean) => {
          if (reduced || (touched() && !force)) return
          stops.forEach((_, i) => later(() => goTo(i), 500 + i * 650))
        },
        stop,
      }
    },

    trustworthy: () => {
      const st = { view: 'home', help: true }
      const card = q('.ax-trust')
      const back = q<HTMLButtonElement>('.ax-back')
      const render = () => {
        qa('.ax-view').forEach(v => (v.hidden = v.dataset.view !== st.view))
        q('.ax-addr').textContent = st.view === 'nf' ? 'example.sk/old-offer' : 'example.sk'
        back.disabled = st.view === 'home'
        card.toggleAttribute('data-bare', !st.help)
        q('.ax-n404').textContent = st.help ? '404' : '404 Not Found'
        q('.ax-nfm').hidden = !st.help
        flip(q('[data-act="help"]'), st.help)
      }
      const goTo = (view: string) => {
        const el = document.activeElement
        st.view = view
        render()
        if (el?.closest('.ax-view[hidden]')) (view === 'nf' ? back : q('[data-act="broken"]')).focus()
      }
      on('broken', () => goTo('nf'))
      on('home', () => goTo('home'))
      on('help', () => ((st.help = !st.help), render()))
      return { reset: () => (Object.assign(st, { view: 'home', help: true }), render()) }
    },
  }

  const make = kinds[panel.dataset.area ?? '']
  if (!make) throw new Error(`no demo for the area ${panel.dataset.area}`)
  const demo = make()
  // a hand on the demo ends its intro
  stage.addEventListener('pointerdown', stop)
  stage.addEventListener('keydown', stop)
  const enter = (force = false) => {
    stop()
    demo.reset()
    demo.intro?.(force)
  }
  return {
    reset: () => (stop(), demo.reset()),
    enter,
    leave: () => (stop(), demo.stop?.()),
    replay: () => enter(true),
  }
}

export function startAreas({ reduced }: { reduced: boolean }) {
  const root = document.querySelector<HTMLElement>('[data-areas]')
  if (!root || root.classList.contains('is-tabs')) return
  const panels = [...root.querySelectorAll<HTMLElement>('.area')]
  const list = document.createElement('div')
  list.className = 'area-tabs'
  list.setAttribute('role', 'tablist')
  list.setAttribute('aria-label', 'The six areas')

  const span = (cls: string, text = '') => {
    const s = document.createElement('span')
    s.className = cls
    s.textContent = text
    return s
  }
  const tabs = panels.map((panel, i) => {
    const tab = document.createElement('button')
    tab.type = 'button'
    tab.className = 'tab'
    tab.id = `tab-${panel.dataset.area}`
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panel.id)
    const n = span('tab-n', String(i + 1).padStart(2, '0'))
    n.setAttribute('aria-hidden', 'true')
    const more = span('tab-more')
    more.append(span('tab-line', panel.querySelector('.area-head p')?.textContent ?? ''))
    const prog = document.createElement('i')
    prog.className = 'tab-prog'
    prog.setAttribute('aria-hidden', 'true')
    tab.append(n, span('tab-name', panel.querySelector('h3')?.textContent ?? ''), more, prog)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    list.append(tab)
    return tab
  })
  root.prepend(list)
  root.classList.add('is-tabs')

  let touched = false
  const demos = panels.map(p => createDemo(p, reduced, () => touched))
  let current = -1
  const play = (panel: HTMLElement) => {
    panel.classList.remove('is-playing')
    if (reduced) return
    void panel.offsetWidth
    panel.classList.add('is-playing')
  }

  function select(i: number, { focus = false, replay = true } = {}) {
    const same = i === current
    if (current >= 0 && !same) demos[current]!.leave()
    current = i
    tabs.forEach((tab, n) => {
      tab.setAttribute('aria-selected', String(n === i))
      tab.tabIndex = n === i ? 0 : -1
      panels[n]!.hidden = n !== i
    })
    if (focus) tabs[i]!.focus()
    if (list.scrollWidth > list.clientWidth) {
      const left = tabs[i]!.offsetLeft - (list.clientWidth - tabs[i]!.offsetWidth) / 2
      list.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' })
    }
    if (replay || !same) {
      play(panels[i]!)
      demos[i]!.enter()
    }
  }

  select(0, { replay: false })
  demos[0]?.reset()

  // by hand: any press or key in the section ends the auto-advance
  const stopAuto = () => {
    touched = true
    root.removeAttribute('data-auto')
  }
  root.addEventListener('pointerdown', stopAuto)
  root.addEventListener('keydown', stopAuto)
  panels.forEach((p, n) =>
    p.querySelector('[data-act="replay"]')?.addEventListener('click', () => {
      stopAuto()
      play(p)
      demos[n]!.replay()
    }),
  )
  tabs.forEach((tab, i) =>
    tab.addEventListener('click', () => {
      stopAuto()
      select(i)
    }),
  )
  list.addEventListener('keydown', event => {
    const last = tabs.length - 1
    const to: number | undefined = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowDown: (current + 1) % tabs.length,
      ArrowLeft: (current + last) % tabs.length,
      ArrowUp: (current + last) % tabs.length,
      Home: 0,
      End: last,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    stopAuto()
    select(to, { focus: true })
  })

  if (reduced) return

  // on its own, once in view; paused while hovered, focused or out of view
  let visible = false
  let hover = false
  let focused = false
  const hold = () => root.classList.toggle('is-held', !visible || hover || focused)
  root.classList.add('is-held')
  root.dataset.auto = 'on'
  new IntersectionObserver(
    ([e]) => {
      const first = !visible && !!e?.isIntersecting && !root.dataset.started
      visible = !!e?.isIntersecting
      if (first) {
        root.dataset.started = '1'
        play(panels[current]!)
      }
      hold()
    },
    { threshold: 0.35 },
  ).observe(root)
  root.addEventListener('pointerenter', () => ((hover = true), hold()))
  root.addEventListener('pointerleave', () => ((hover = false), hold()))
  root.addEventListener('focusin', () => ((focused = true), hold()))
  root.addEventListener('focusout', () => ((focused = false), hold()))
  list.addEventListener('animationend', event => {
    if (!(event.target as Element).classList.contains('tab-prog') || root.dataset.auto !== 'on') return
    select((current + 1) % tabs.length)
  })
}
