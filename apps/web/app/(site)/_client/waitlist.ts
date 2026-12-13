// The waitlist form: prefill from the fragment, check the fields, send the sign-up to /api/waitlist and show the done
// card only once it is stored. Without scripts the form posts and the API sends the visitor back with ?sent=1 or
// ?error=<code>. The check squares light as the form is answered (DESIGN.md §5).

const SITES = ['mine', 'client', 'prospect', 'built-by-someone-else']
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Whether a typed address is a website: http(s), with a domain; `example.com` is taken as https. */
function webAddress(typed: string): boolean {
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname.includes('.')
  } catch {
    return false
  }
}

export function startWaitlist({ reduced }: { reduced: boolean }) {
  const root = document.querySelector<HTMLElement>('[data-wl]')
  // once per page (React runs effects twice in development)
  if (!root || 'started' in root.dataset) return
  root.dataset.started = ''
  const $ = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const form = $<HTMLFormElement>('[data-wl-form]')
  const fields = $<HTMLFieldSetElement>('[data-wl-fields]')
  const email = form.elements.namedItem('email') as HTMLInputElement
  const url = form.elements.namedItem('url') as HTMLInputElement
  const founding = form.elements.namedItem('founding') as HTMLInputElement
  const consent = form.elements.namedItem('consent_version') as HTMLInputElement
  const siteRadios = [...form.querySelectorAll<HTMLInputElement>('input[name="site"]')]
  const siteValue = () => siteRadios.find(r => r.checked)?.value ?? ''
  const submit = $<HTMLButtonElement>('[data-wl-submit]')
  const label = $('[data-wl-submit-label]')
  const network = $('[data-wl-network]')
  const networkTitle = $('[data-wl-network-title]')
  const networkText = $('[data-wl-network-text]')
  const retry = $<HTMLButtonElement>('[data-wl-retry]')
  const done = $('[data-wl-done]')
  const status = $('[data-wl-status]')

  form.noValidate = true

  // prefill from the fragment (the scan and fork pages link here as /waitlist#url=…&site=…&founding=1): kept out of the
  // query, so the address is in no request log. founding=1 only shows the offer; it never ticks the box.
  const hash = new URLSearchParams(location.hash.slice(1))
  const site = hash.get('site')
  if (site && SITES.includes(site)) siteRadios.forEach(r => (r.checked = r.value === site))
  if (hash.get('url')) url.value = hash.get('url')!
  if (hash.get('founding') === '1') root.querySelectorAll<HTMLElement>('[data-wl-founding]').forEach(el => (el.dataset.highlight = ''))
  if (hash.has('url') || hash.has('site') || hash.has('founding')) history.replaceState(null, '', location.pathname + location.search)

  // ---- checking
  function problems(): [HTMLInputElement, string][] {
    const list: [HTMLInputElement, string][] = []
    const e = email.value.trim()
    if (!e) list.push([email, 'Enter your email address, so we can write when the watch opens.'])
    else if (!EMAIL.test(e)) list.push([email, `"${e}" doesn't look like an email address. It needs a name, an @ and a domain, like you@studio.com.`])
    const u = url.value.trim()
    if (u) {
      if (!webAddress(u)) list.push([url, 'Give the address like https://example.com. Or leave it empty.'])
    }
    return list
  }

  const errorOf = (input: HTMLInputElement) => document.getElementById(`${input.id}-error`)!
  function clearError(input: HTMLInputElement) {
    input.removeAttribute('aria-invalid')
    input.removeAttribute('aria-describedby')
    const err = errorOf(input)
    err.hidden = true
    err.textContent = ''
    paint()
  }
  const clearErrors = () => [email, url].forEach(clearError)

  // each message sits under its field and is tied to it; focus goes to the first field with a problem
  function showErrors(list: [HTMLInputElement, string][]) {
    clearErrors()
    for (const [input, text] of list) {
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', `${input.id}-error`)
      const err = errorOf(input)
      err.textContent = text
      err.hidden = false
    }
    paint()
  }

  // ---- states
  function setSending(on: boolean) {
    fields.disabled = on
    submit.disabled = on
    if (on) submit.setAttribute('aria-busy', 'true')
    else submit.removeAttribute('aria-busy')
    label.textContent = on ? 'Joining…' : 'Join the waitlist'
    status.textContent = on ? 'Joining the waitlist' : ''
  }

  function showSuccess(withFounding: boolean) {
    $('[data-wl-done-email]').textContent = email.value.trim()
    $('[data-wl-done-url]').hidden = !url.value.trim()
    root!.dataset.state = withFounding ? 'success-founding' : 'success'
    paint()
    done.classList.add('wl-show')
    $('[data-wl-done-founding]').hidden = !withFounding
    done.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  }

  function showBanner(title: string, text: string, canRetry: boolean) {
    networkTitle.textContent = title
    networkText.textContent = text
    retry.hidden = !canRetry
    network.hidden = false
    network.focus()
  }

  async function send() {
    network.hidden = true
    setSending(true)
    let response: Response
    try {
      response = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.value.trim(),
          url: url.value.trim(),
          site: siteValue(),
          founding: founding.checked,
          consent_version: consent.value,
        }),
      })
    } catch {
      setSending(false)
      showBanner("We couldn't reach the list", 'Nothing was saved. Your answers are still here.', true)
      return
    }
    setSending(false)
    if (response.status === 201) return showSuccess(founding.checked)
    const body = (await response.json().catch(() => ({}))) as { error?: string; field?: string }
    const sentence = body.error ? `${body.error.charAt(0).toUpperCase()}${body.error.slice(1)}.` : ''
    if (response.status === 400 && (body.field === 'email' || body.field === 'url')) {
      const input = body.field === 'email' ? email : url
      showErrors([[input, sentence]])
      input.focus()
    } else if (response.status === 429) {
      const minutes = Math.max(1, Math.ceil(Number(response.headers.get('retry-after') ?? 0) / 60))
      showBanner('Too many sign-ups', `${sentence} Nothing was saved; try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`, false)
    } else if (response.status === 400) showBanner('This page is out of date', `${sentence} Nothing was saved.`, false)
    else showBanner("We couldn't reach the list", `${sentence || 'Something went wrong on our side.'} Nothing was saved. Your answers are still here.`, true)
  }

  function trySend() {
    const list = problems()
    if (list.length) {
      network.hidden = true
      showErrors(list)
      list[0]![0].focus()
      return
    }
    clearErrors()
    void send()
  }
  form.addEventListener('submit', event => {
    event.preventDefault()
    trySend()
  })
  retry.addEventListener('click', trySend)
  // an error clears once the field is changed
  for (const input of [email, url])
    input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') !== 'true') return
      if (problems().every(([i]) => i !== input)) clearError(input)
    })

  // the answer is optional: clicking the chosen chip again clears it
  let chosen = siteValue()
  for (const r of siteRadios)
    r.addEventListener('click', () => {
      if (chosen === r.value) {
        r.checked = false
        chosen = ''
      } else chosen = r.value
    })

  // ---- the check: the footer's tick geometry (8 rows, arms 0.45 * rows and rows long, squares 2 wide). Its squares
  // light in a scattered order (a fixed shuffle), so the check fills in without reading as a progress bar
  const field = $('[data-wl-squares]')
  const ROWS = 8
  const LEFT = Math.round(ROWS * 0.45)
  const COLS = LEFT + ROWS + 1
  const CX = Math.floor((COLS - (LEFT + ROWS)) / 2) + LEFT - 1
  const stroke: [number, number][] = []
  const seen = new Set<number>()
  const put = (c: number, r: number) => {
    const k = r * COLS + c
    if (!seen.has(k)) {
      seen.add(k)
      stroke.push([c, r])
    }
  }
  for (let j = LEFT - 1; j >= 0; j--) {
    put(CX - j, ROWS - 1 - j)
    put(CX - j + 1, ROWS - 1 - j)
  }
  for (let j = 0; j < ROWS; j++) {
    put(CX + j, ROWS - 1 - j)
    put(CX + j + 1, ROWS - 1 - j)
  }
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  for (let i = stroke.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[stroke[i], stroke[j]] = [stroke[j]!, stroke[i]!]
  }
  const cells = stroke.map(([c, r], n) => {
    const el = document.createElement('i')
    el.style.gridArea = `${r + 1} / ${c + 1}`
    el.style.setProperty('--n', String(n))
    field.append(el)
    return el
  })
  field.style.setProperty('--count', String(cells.length))
  // each answer lights the next share of the squares; a missing optional answer is skipped
  const SHARE = { email: 0.45, url: 0.2, site: 0.2, founding: 0.15 }
  function paint() {
    const success = root!.dataset.state?.startsWith('success')
    field.classList.toggle('wl-settle', !!success)
    const invalid = (input: HTMLInputElement) => input.getAttribute('aria-invalid') === 'true'
    const bad = problems().map(([i]) => i)
    const answers: Record<keyof typeof SHARE, string> = {
      email: invalid(email) ? 'bad' : email.value.trim() && !bad.includes(email) ? 'on' : '',
      url: invalid(url) ? 'bad' : url.value.trim() && !bad.includes(url) ? 'on' : '',
      site: siteValue() ? 'on' : '',
      founding: founding.checked ? 'on' : '',
    }
    const mark: string[] = new Array<string>(cells.length).fill(success ? 'on' : '')
    if (!success) {
      let from = 0
      for (const [name, share] of Object.entries(SHARE) as [keyof typeof SHARE, number][]) {
        if (!answers[name]) continue
        const to = Math.min(cells.length, from + Math.round(share * cells.length))
        mark.fill(answers[name], from, to)
        from = to
      }
    }
    cells.forEach((c, n) => (c.className = mark[n]!))
  }
  form.addEventListener('input', paint)
  form.addEventListener('change', paint)
  form.addEventListener('click', () => queueMicrotask(paint))
  paint()
}
