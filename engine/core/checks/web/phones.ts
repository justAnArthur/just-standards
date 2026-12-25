export const digits = (text: string) => text.replace(/\D/g, '')

/** The digits that identify a number wherever it's written: without `+`, `00`, the trunk `0`. */
const core = (phone: string) => digits(phone).replace(/^00/, '').replace(/^0/, '')

/** Two numbers are one: the same digits, give or take the country code (`+421 2 2086 2620` and `02/2086 2620`). */
export function samePhone(a: string, b: string) {
  const [x, y] = [core(a), core(b)]
  if (x.length < 6 || y.length < 6) return false
  const [long, short] = x.length >= y.length ? [x, y] : [y, x]
  return long === short || (long.endsWith(short) && long.length - short.length <= 3)
}

// one separator at most between digits, and a `(0)` after the country code: "+421 900 200 200 (0,60 €/min)" ends at 200
const INTERNATIONAL = /(?<![\w+])\+[1-9]\d{0,3}(?:\s?\(0\))?(?:[ \u00a0./-]?\d){5,13}(?!\d)/g
const LABELED =
  /(?:\btel\b\.?|telef[oó]n\w*|phone|mobil\w*|\bmob\b\.?|\bgsm\b|call us|volajte|zavolajte|infolinka|hotline|s[ií]mi|telefon)\s*[:.]?\s*((?:\+|00)?\d(?:[ \u00a0./-]?\d){6,14})(?!\d)/gi

/** The phone numbers written in a text: international ones (`+421 …`) anywhere, national ones after a label (`Tel.: 02/…`). */
export function phonesIn(text: string) {
  const found: string[] = []
  const add = (number: string, at: number) => {
    const count = digits(number).length
    if (count < 7 || count > 15) return
    if (/fax\W*$/i.test(text.slice(Math.max(0, at - 12), at))) return
    if (!found.some(other => samePhone(other, number))) found.push(number.trim())
  }
  for (const match of text.matchAll(INTERNATIONAL)) add(match[0], match.index)
  for (const match of text.matchAll(LABELED)) add(match[1] as string, match.index)
  return found
}

export const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
