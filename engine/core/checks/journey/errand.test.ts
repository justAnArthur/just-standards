import { describe, expect, test } from 'bun:test'
import type { Page } from '../web/index.ts'
import { errandOf, hasAmount, speaksOf } from './errand.ts'

const base = 'https://acme.test/'
const page = (body: string, path = '', status = 200): Page => {
  const url = new URL(path, base).href
  const html = `<html><body>${body}</body></html>`
  return { url, final: url, status, headers: new Headers({ 'content-type': 'text/html' }), html, sent: html }
}
const taskOf = async (...pages: Page[]) => (await errandOf(pages, base))?.task

describe('speaksOf', () => {
  test('whole words, folded, in each language', () => {
    for (const text of ['Book now', 'Termin vereinbaren', 'Rezervovať', 'Rezervace', 'Забронировать']) expect(speaksOf('booking', text), text).toBe(true)
    for (const text of ['Pricing', 'Preise', 'Cenník', 'Ceník', 'Цены']) expect(speaksOf('price', text), text).toBe(true)
    for (const text of ['Contact us', 'Kontakt', 'Kontakty', 'Контакты']) expect(speaksOf('contact', text), text).toBe(true)
  })

  test('the noun "book" is no booking', () => {
    for (const text of ['Buy my book', 'The book', '/the-book', 'Book club']) expect(speaksOf('booking', text), text).toBe(false)
    for (const text of ['Book', '/en/book', 'book.html', 'Book online', 'Book a table', 'Book your stay']) expect(speaksOf('booking', text), text).toBe(true)
  })

  test('not inside a longer word, and not ordering', () => {
    for (const text of ['Bookmark', 'Order now', 'Buy', 'Facebook']) expect(speaksOf('booking', text), text).toBe(false)
  })
})

test('an amount has its currency', () => {
  for (const text of ['74 €', '€9', '4,90 €', '$1,200.00', '120 Kč', 'EUR 48', '900 руб.']) expect(hasAmount(text), text).toBe(true)
  for (const text of ['2026', 'open 24/7', '3 kroky', 'Europe 2']) expect(hasAmount(text), text).toBe(false)
})

describe('errandOf', () => {
  test('a booking link, button or form on the same site', async () => {
    expect(await taskOf(page('<a href="/book">Reserve a table</a>'))).toBe('booking')
    expect(await taskOf(page('<a href="https://www.acme.test/rezervacia">Tu</a>'))).toBe('booking')
    expect(await taskOf(page('<button>Make an appointment</button>'))).toBe('booking')
    expect(await taskOf(page('<form action="/appointment"><input></form>'))).toBe('booking')
  })

  test('a link to another host, or ordering, is no booking', async () => {
    expect(await taskOf(page('<a href="https://other.test/book">Book</a>'))).toBeUndefined()
    expect(await taskOf(page('<button>Order now</button>'))).toBeUndefined()
  })

  test('booking before price before contact, over all the pages', async () => {
    const contact = page('<a href="mailto:a@acme.test">Write</a>')
    const price = page('<p>Haircut 20 €</p>', 'prices')
    const booking = page('<button>Book</button>', 'b')
    expect(await errandOf([contact, price, booking], base)).toMatchObject({ task: 'booking', seen: booking.url })
    expect(await errandOf([contact, price], base)).toMatchObject({ task: 'price', seen: price.url })
    expect(await errandOf([contact], base)).toMatchObject({ task: 'contact', seen: contact.url })
  })

  test('the first page that shows it is the one seen', async () => {
    const first = page('<p>5 €</p>', 'a')
    expect((await errandOf([first, page('<p>6 €</p>', 'b')], base))?.seen).toBe(first.url)
  })

  test('a price link or a tel: link counts, hidden text and error pages do not', async () => {
    expect(await taskOf(page('<a href="/cennik">Ponuka</a>'))).toBe('price')
    expect(await taskOf(page('<a href="tel:+421900000000">Call</a>'))).toBe('contact')
    expect(await taskOf(page('<p hidden>5 €</p>'))).toBeUndefined()
    expect(await taskOf(page('<button>Book</button>', 'gone', 404))).toBeUndefined()
  })
})
