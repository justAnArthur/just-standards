import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import serverRendered, { MIN_WORDS, pageProblems, served } from './check.ts'

const words = (n: number, prefix = 'slovo') => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ')
const pages: Record<string, string> = {
  '/shell': '<html><body><div id="root"></div><script>render()</script></body></html>',
  '/main': `<html><body><header><nav>${words(200)}</nav></header><main><h1>Prenájom áut</h1><p>${words(150)}</p></main></body></html>`,
  // a Next.js page whose content streamed into a hidden boundary still has it in the HTML
  '/streamed': `<html><body><div hidden id="S:0"><h1>Vans</h1><p>${words(130)}</p></div><script>$RC("B:0","S:0")</script></body></html>`,
  '/chrome-only': `<html><body><header><h1>Logo</h1></header><main></main><footer>${words(300)}</footer></body></html>`,
}

describe('one page', () => {
  test('an app shell fails: no h1, no words', async () => {
    const { problems } = await pageProblems(pages['/shell'] as string)
    expect(problems).toContain('no h1 with text in the HTML as served')
    expect(problems).toContain(`0 words of visible text in the body outside header, nav and footer, under ${MIN_WORDS}: the content comes only with JavaScript`)
  })

  test('counts the words of main, not the nav', async () => {
    expect(await served(pages['/main'] as string)).toMatchObject({ h1: 'Prenájom áut', where: 'main', words: 152 })
    expect((await pageProblems(pages['/main'] as string)).problems).toEqual([])
  })

  test('streamed content in a hidden boundary counts; scripts do not', async () => {
    expect(await served(pages['/streamed'] as string)).toMatchObject({ h1: 'Vans', words: 131 })
  })

  test('a page whose only text is header and footer fails', async () => {
    expect((await pageProblems(pages['/chrome-only'] as string)).problems.join()).toContain('0 words')
  })

  test('a server-rendered page whose scripts repeat its own text (an RSC payload) passes', async () => {
    const text = words(150, 'auto')
    const page = `<html><body><main><h1>Fleet</h1><p>${text}</p></main><script>self.__next_f.push([1,"${text}"])</script></body></html>`
    expect((await pageProblems(page)).problems).toEqual([])
  })
})

// the cheapest hacks: an h1 and 120 words of lorem ipsum in the shell, the real content in a JSON blob a script draws
const lorem = `Lorem ipsum dolor sit amet, consectetur adipiscing elit. ${words(130, 'ipsum')}`
const content = (page: string) =>
  JSON.stringify({ props: { paragraphs: Array.from({ length: 40 }, (_, i) => `The ${page} page: ${words(10, `${page}x${i}y`)}`) } })
const shell = (page: string) =>
  html(
    `<title>Acme</title>`,
    `<main><h1>Acme</h1><p>${lorem}</p></main><div id="root"></div><script id="__NEXT_DATA__" type="application/json">${content(page)}</script>`,
  )
const junk = site({ '/': shell('home'), '/fleet': shell('fleet'), '/prices': shell('prices') })
// the same shell with real-looking words on every page: the pages' own content never reaches the HTML
const sameShell = html('<title>Acme</title>', `<main><h1>Acme car rental</h1><p>${words(150, 'rent')}</p></main>`)
const repeated = site({ '/': sameShell, '/fleet': sameShell, '/prices': sameShell })
const good = site({
  '/': html('<title>Acme</title>', `<main><h1>Acme</h1><p>${words(150, 'home')}</p></main>`),
  '/fleet': html('<title>Fleet</title>', `<main><h1>Fleet</h1><p>${words(150, 'fleet')}</p></main>`),
  '/prices': html('<title>Prices</title>', `<main><h1>Prices</h1><p>${words(150, 'price')}</p></main>`),
})
afterAll(() => [junk, repeated, good].forEach(s => s.server.stop(true)))

test('pages each serving their own content, the same to crawlers, pass', async () => {
  expect(await serverRendered(good.ctx())).toMatchObject({ state: 'pass' })
})

test('junk: an h1 and lorem ipsum in the shell, the real content in a script, fails', async () => {
  const outcome = await serverRendered(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('the served text is filler ("Lorem ipsum")')
  expect(outcome.evidence).toContain('JavaScript draws the content')
})

test('junk: one shell of real-looking words on every page fails', async () => {
  const outcome = await serverRendered(repeated.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('3 pages serve the same main text')
})
