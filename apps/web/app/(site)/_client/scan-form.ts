// The address fields of the checker page: lamps light as the address takes shape, the domain resolves into a chip, and
// a valid address leaves through the field of squares to /scan#url=<address>. The address goes in the fragment, which
// no request carries, so it never lands in a request log; the scan page starts the scan from it.
import { go, parseSite } from './transition.ts'

function startOne(form: HTMLFormElement, reduced: boolean) {
  const input = form.querySelector<HTMLInputElement>('input')
  if (!input) return
  const lamps = [...form.querySelectorAll<HTMLElement>('.tr-lamps i')]
  // the hero's form has a chip and a message line below it; the last one leans on the browser's own message
  const line = form.nextElementSibling?.matches('.tr-line') ? form.nextElementSibling : null
  const chip = line?.querySelector<HTMLElement>('[data-url-chip]') ?? null
  const host = line?.querySelector<HTMLElement>('[data-url-host]') ?? null
  const msg = line?.querySelector<HTMLElement>('[data-url-msg]') ?? null
  form.noValidate = true

  const light = (n: number, state = 'met') =>
    lamps.forEach((lamp, i) => {
      if (i < n) lamp.dataset.s = state
      else delete lamp.dataset.s
    })
  const clearError = () => {
    if (msg) {
      msg.hidden = true
      msg.textContent = ''
    }
    input.setCustomValidity('')
    input.removeAttribute('aria-invalid')
    delete form.dataset.invalid
  }

  input.addEventListener('input', () => {
    clearError()
    const raw = input.value.trim()
    const site = parseSite(raw)
    if (chip) chip.hidden = !site
    if (site && host) host.textContent = site.shown
    if (site) {
      form.dataset.ready = ''
      light(lamps.length)
      const lastLamp = lamps[lamps.length - 1]
      if (!reduced && lastLamp) lastLamp.dataset.s = 'manual'
    } else {
      delete form.dataset.ready
      light(Math.min(lamps.length - 1, Math.ceil(raw.length / 4)))
    }
  })

  form.addEventListener('submit', event => {
    event.preventDefault()
    const raw = input.value.trim()
    const site = parseSite(raw)
    if (!site) {
      const text = raw ? "That doesn't look like a web address yet. Try your-site.com." : "Enter your website's address first."
      if (msg) {
        msg.textContent = text
        msg.hidden = false
      } else {
        input.setCustomValidity(text)
        input.reportValidity()
      }
      if (chip) chip.hidden = true
      input.setAttribute('aria-invalid', 'true')
      delete form.dataset.ready
      light(1, 'not_met')
      form.dataset.invalid = ''
      setTimeout(() => delete form.dataset.invalid, 400)
      input.focus()
      return
    }
    form.dataset.busy = ''
    go(`/scan#url=${encodeURIComponent(site.href)}`, { from: form })
  })
}

export function startScanForms({ reduced }: { reduced: boolean }) {
  for (const form of document.querySelectorAll<HTMLFormElement>('[data-scan-form]')) {
    if ('started' in form.dataset) continue
    form.dataset.started = ''
    startOne(form, reduced)
  }
}
