import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import about from './check.ts'

const story =
  'Acme was founded in 1998 by two sisters who rented out their only van. Today twelve people look after forty cars at the airport and in the old town, and one of them always answers the phone.'
const sites: ReturnType<typeof site>[] = []
const run = (routes: Parameters<typeof site>[0]) => {
  const served = site(routes)
  sites.push(served)
  return about(served.ctx())
}
const home = (body: string, lang = 'en') =>
  html('<title>Acme</title>', `<nav><a href="/fleet">Fleet</a></nav><main><h1>Cars for hire</h1><p>Book today.</p>${body}</main>`, lang)
afterAll(() => sites.forEach(({ server }) => server.stop(true)))

test('a page whose text stands beside <main> is not empty', async () =>
  expect(
    (
      await run({
        '/': home('<a href="/o-nas">O nás</a>', 'sk'),
        '/o-nas': html('<title>O nás</title>', `<main><h1>O nás – rodinný penzión v Tatrách od 1998</h1></main><section>${story}</section>`, 'sk'),
      })
    ).state,
  ).toBe('pass'))

describe('a page or a section about the site is met', () => {
  test('a page', async () => expect((await run({ '/': home('<a href="/about-us">About us</a>'), '/about-us': home(`<p>${story}</p>`) })).state).toBe('pass'))
  test('a Slovak page', async () =>
    expect((await run({ '/': home('<a href="/o-nas">O nás</a>', 'sk'), '/o-nas': home(`<p>${story}</p>`, 'sk') })).state).toBe('pass'))
  test('a section of a one-page site', async () => {
    expect((await run({ '/': home(`<a href="#about">About</a><section id="about"><h2>Two sisters</h2><p>${story}</p></section>`) })).state).toBe('pass')
    expect((await run({ '/': home(`<section><h2>Über uns</h2><p>${story}</p></section>`, 'de') })).state).toBe('pass')
  })
})

test('junk: an empty page and a dead link are not met', async () => {
  expect((await run({ '/': home('<a href="/about">About</a>'), '/about': home('') })).state).toBe('fail')
  expect((await run({ '/': home('<a href="/about">About</a>') })).state).toBe('fail')
})
test('a site without one goes to a person: its home page may say it, in any language', async () => {
  expect((await run({ '/': home('<p>We are a family guesthouse with four rooms.</p>') })).state).toBe('manual')
  expect((await run({ '/': home('<a href="/blog/abroad">What nobody tells you about renting a car abroad</a>') })).state).toBe('manual')
  expect((await run({ '/': home('<a href="/x">私たち</a>', 'ja') })).state).toBe('manual')
})
test('a label that only holds the word is no about page', async () =>
  expect((await run({ '/': home('<a href="/booking">Ask about availability</a><a href="/#100%">About</a>') })).state).toBe('manual'))
test('a page that scripts draw is not measured', async () => {
  expect((await run({ '/': html('<title>Acme</title>', '<div id="root"></div><script src="/a.js"></script>') })).state).toBe('error')
  expect(
    (await run({ '/': home('<a href="/about">About</a>'), '/about': html('<title>About</title>', '<div id="root"></div><script src="/a.js"></script>') }))
      .state,
  ).toBe('error')
})
