// Which of the three tasks a site is walked for, decided from the crawl's pages alone: no model, no request.
import type { JourneyTask } from '../../workspace/index.ts'
import { local, refused } from '../expect.ts'
import { hostOf, type Page, select, visibleText } from '../web/index.ts'
import { unescaped, words } from './tools.ts'

export type Task = JourneyTask

export interface Errand {
  task: Task
  goal: string
  /** how far the walk may go */
  lastSafeStep: string
  /** the address of the page that shows the site has this task */
  seen: string
}

const ERRANDS: Record<Task, Pick<Errand, 'goal' | 'lastSafeStep'>> = {
  booking: {
    goal: 'Find the form where a visitor books or reserves an appointment or a service.',
    lastSafeStep: 'Stop at the booking form: fill in nothing and send nothing.',
  },
  price: { goal: 'Find what the services or products of this site cost.', lastSafeStep: 'Stop at the price: order and pay nothing.' },
  contact: { goal: 'Find how to contact this business.', lastSafeStep: 'Stop at the contact details: send nothing.' },
}

/** Compared after `words()`: lower case, no accents. "order" and "buy" are not booking. */
const WORDS: Record<Task, string[]> = {
  booking: [
    ...['booking', 'bookings', 'reserve', 'reservation', 'reservations', 'appointment', 'appointments'],
    ...['buchen', 'buchung', 'reservieren', 'reservierung', 'termin', 'terminbuchung', 'terminvereinbarung'],
    ...['rezervovať', 'rezervácia', 'rezervácie', 'rezervujte', 'rezervuj'],
    ...['rezervace', 'objednat se'],
    ...['бронировать', 'забронировать', 'бронирование', 'бронь', 'записаться', 'онлайн запись'],
  ],
  price: [
    ...['price', 'prices', 'pricing', 'price list', 'rates', 'tariff', 'tariffs'],
    ...['preis', 'preise', 'preisliste', 'tarif', 'tarife'],
    ...['cena', 'ceny', 'cenník', 'cenníky'],
    ...['ceník', 'ceníky'],
    ...['цена', 'цены', 'стоимость', 'прайс', 'тарифы'],
  ],
  contact: [
    ...['contact', 'contacts', 'contact us'],
    ...['kontakt', 'kontakte', 'kontaktieren'],
    ...['kontakty', 'kontaktujte'],
    ...['контакт', 'контакты', 'связаться'],
  ],
}

const PHRASES = Object.fromEntries(Object.entries(WORDS).map(([task, list]) => [task, list.map(phrase => ` ${words(phrase).join(' ')} `)])) as Record<
  Task,
  string[]
>

// "book" is a noun too ("My book"): it books only alone, or before what one books
const BOOKS = /^ book $| book (?:now|a|an|online|your|our|the next|table|appointment|room|rooms|tickets|visit|stay) /

/** Whether a text holds one of the task's words, whole. */
export function speaksOf(task: Task, text: string) {
  const spaced = ` ${words(text).join(' ')} `
  // a path's segments are each a text of their own
  const books = () => text.split('/').some(part => BOOKS.test(` ${words(part.replace(/\.[a-z]+$/i, '')).join(' ')} `))
  return PHRASES[task].some(phrase => spaced.includes(phrase)) || (task === 'booking' && books())
}

const SIGN = String.raw`[€£$₽¥]`
const CODE = String.raw`(?:eur|usd|gbp|chf|czk|pln|huf|dkk|sek|nok|ron|rub)`
const SUFFIX = String.raw`(?:eur|usd|gbp|chf|czk|pln|huf|dkk|sek|nok|ron|rub|kč|zł|ft|kr|lei|грн|руб|рублей)`
const AMOUNT = new RegExp(String.raw`(?:${SIGN}|(?<!\p{L})${CODE})\s?\d|\d\s?(?:${SIGN}|${SUFFIX}(?!\p{L}))`, 'iu')

/** Whether a text holds an amount with its currency, on either side: "74 €", "$1,200.00", "120 Kč", "EUR 48". */
export const hasAmount = (text: string) => AMOUNT.test(text)

/** Whether a link, a mailto: or a tel: of the page stands for the task: a link to another host is none of the site's. */
async function linksTo(task: Task, page: Page, base: string) {
  for (const anchor of await select(page.html, 'a[href]')) {
    const href = anchor.attrs.href?.trim() ?? ''
    if (task === 'contact' && /^(mailto|tel):/i.test(href)) return true
    if (!URL.canParse(href, page.final)) continue
    const url = new URL(href, page.final)
    if (!/^https?:$/.test(url.protocol) || hostOf(local(url.href)) !== hostOf(local(base))) continue
    if ([anchor.text, anchor.attrs['aria-label'] ?? '', anchor.attrs.title ?? '', unescaped(url.pathname)].some(text => speaksOf(task, text))) return true
  }
  return false
}

async function hasBooking(page: Page, base: string) {
  if (await linksTo('booking', page, base)) return true
  const buttons = await select(page.html, 'button, input[type="submit" i], input[type="button" i], [role="button"]')
  if (buttons.some(button => [button.text, button.attrs.value ?? '', button.attrs['aria-label'] ?? ''].some(text => speaksOf('booking', text)))) return true
  const forms = await select(page.html, 'form')
  return forms.some(({ attrs }) =>
    [attrs.name ?? '', attrs.id ?? '', attrs['aria-label'] ?? '', unescaped(attrs.action ?? '')].some(text => speaksOf('booking', text)),
  )
}

const SIGNS: Record<Task, (page: Page, base: string) => Promise<boolean>> = {
  booking: hasBooking,
  price: async (page, base) => hasAmount(await visibleText(page.html)) || (await linksTo('price', page, base)),
  contact: (page, base) => linksTo('contact', page, base),
}

/** The first task, booking before price before contact, that a crawled page shows the site to have; undefined for none. */
export async function errandOf(pages: Page[], base: string): Promise<Errand | undefined> {
  const read = pages.filter(page => page.html && page.status < 400 && !refused(page.status, page.headers))
  for (const task of Object.keys(SIGNS) as Task[]) for (const page of read) if (await SIGNS[task](page, base)) return { task, ...ERRANDS[task], seen: page.url }
}
