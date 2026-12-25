import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, serve } from 'just-standards/sdk/testing/browser'
import { html } from 'just-standards/sdk/testing/web'
import { MIN_WORDS, pageProblems, renderedOf, renderedProblem, served } from './check.ts'

setDefaultTimeout(90_000)

const words = (n: number, prefix = 'slovo') => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ')
const pages: Record<string, string> = {
  '/shell': '<html><body><div id="root"></div><script>render()</script></body></html>',
  '/main': `<html><body><header><nav>${words(200)}</nav></header><main><h1>Prenájom áut</h1><p>${words(150)}</p></main></body></html>`,
  // a Next.js page whose content streamed into a hidden boundary still has it in the HTML
  '/streamed': `<html><body><div hidden id="S:0"><h1>Vans</h1><p>${words(130)}</p></div><script>$RC("B:0","S:0")</script></body></html>`,
  '/chrome-only': `<html><body><header><h1>Logo</h1></header><main></main><footer>${words(300)}</footer></body></html>`,
}

// a Next 16 page's React Server Components payload: class names, prop keys and the page's own text, as flight data
const flight = (text: string) =>
  Array.from(
    { length: 120 },
    (_, i) =>
      `<script>self.__next_f.push([1,"${i}:[\\"$\\",\\"div\\",null,{\\"className\\":\\"flex items-center gap-${i} px-${i} text-sm font-medium tw${i}a tw${i}b\\",\\"children\\":\\"${i ? '' : text}\\"}]\\n"])</script>`,
  ).join('')

describe('one page', () => {
  test('an app shell fails: no words', async () => {
    const { problems } = await pageProblems(pages['/shell'] as string)
    expect(problems).toContain(`0 words of visible text in the body outside header, nav and footer, under ${MIN_WORDS}: the content comes only with JavaScript`)
  })

  test('counts the words of main, not the nav', async () => {
    expect(await served(pages['/main'] as string)).toMatchObject({ h1: 'Prenájom áut', where: 'main', words: 152 })
    expect((await pageProblems(pages['/main'] as string)).problems).toEqual([])
  })

  test('a page that leaves out <head> and <body> (HTML allows it) reads as a browser reads it', async () => {
    const bare = `<!doctype html><title>Essays</title><main><h1>Essays</h1><p>${words(130, 'essay')}</p></main>`
    expect((await pageProblems(bare)).problems).toEqual([])
    expect(await renderedProblem(bare, await renderedOf(bare))).toBeUndefined()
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

  test("a Next page's flight data (class names, prop keys) is not text only scripts show", async () => {
    const page = `<html><body><main><h1>UTEG</h1><p>${words(150, 'uteg')}</p></main>${flight(words(150, 'uteg'))}</body></html>`
    expect((await pageProblems(page)).problems).toEqual([])
    // hydrated, the DOM shows the same text; the flight scripts are still there and still not text
    expect(await renderedProblem(page, await renderedOf(page))).toBeUndefined()
  })
})

describe('served against rendered', () => {
  const servedPage = `<html><body><main><h1>Fleet</h1><p>${words(130, 'intro')}</p><div id="cars"></div></main></body></html>`
  test('copy a browser shows that the HTML lacks fails, even past the word count', async () => {
    const rendered = servedPage.replace('<div id="cars"></div>', `<div id="cars">${words(400, 'car')}</div>`)
    expect(await renderedProblem(servedPage, await renderedOf(rendered))).toBe(
      'a browser shows 531 distinct words, 25 % of them in the HTML as served: JavaScript draws the content',
    )
  })
  test('an h1 a browser shows that the HTML lacks fails', async () => {
    const headless = servedPage.replace('<h1>Fleet</h1>', '<div id="heading"></div>')
    expect(await renderedProblem(headless, await renderedOf(servedPage))).toBe(
      'a browser shows the h1 "Fleet", which the HTML as served lacks: JavaScript draws the heading',
    )
  })
  // dawn.com and rappler.com, 2026-12-25: a consent notice that a script adds has an h1 of its own
  test('the h1 of a dialog a script adds is not the page’s heading; one the script adds to the page beside it is', async () => {
    const headless = servedPage.replace('<h1>Fleet</h1>', '<div id="heading"></div>')
    for (const open of ['<div role="dialog" aria-label="Consent">', '<div aria-modal="true">', '<dialog open>']) {
      const notice = `${open}<h1>This site asks for consent to use your data</h1></${open.slice(1, 4) === 'div' ? 'div' : 'dialog'}>`
      expect(await renderedProblem(headless, await renderedOf(headless.replace('</body>', `${notice}</body>`)))).toBeUndefined()
      expect(await renderedProblem(headless, await renderedOf(servedPage.replace('</body>', `${notice}</body>`)))).toBe(
        'a browser shows the h1 "Fleet", which the HTML as served lacks: JavaScript draws the heading',
      )
    }
  })

  test('a server-rendered page with no h1 at all is no finding here (seo/one-h1 judges headings)', async () => {
    const page = `<html><body><main><h2>Fleet</h2><p>${words(130, 'intro')}</p></main></body></html>`
    expect((await pageProblems(page)).problems).toEqual([])
    expect(await renderedProblem(page, await renderedOf(page))).toBeUndefined()
  })
  test('text the browser hides (a consent panel in the DOM) is not what it shows', async () => {
    const rendered = servedPage.replace('</main>', `</main><div style="display:none">${words(400, 'consent')}</div>`)
    expect(await renderedProblem(servedPage, { html: rendered, text: (await renderedOf(servedPage)).text })).toBeUndefined()
  })
  test('a banner or widget a script adds to a server-rendered page passes', async () => {
    const rendered = servedPage.replace('</main>', `</main><div role="dialog">${words(40, 'cookie')}</div>`)
    expect(await renderedProblem(servedPage, await renderedOf(rendered))).toBeUndefined()
  })
})

const available = await browserAvailable('ai-visibility/server-rendered')

// the cheapest hacks: an h1 and 120 words of lorem ipsum in the shell, the real content in a JSON blob a script draws
const lorem = `Lorem ipsum dolor sit amet, consectetur adipiscing elit. ${words(130, 'ipsum')}`
const draw = `<script>document.getElementById('root').innerHTML = JSON.parse(document.getElementById('__NEXT_DATA__').textContent).props.paragraphs.map(p => '<p>' + p + '</p>').join('')</script>`
const content = (page: string) =>
  JSON.stringify({ props: { paragraphs: Array.from({ length: 40 }, (_, i) => `The ${page} page: ${words(10, `${page}x${i}y`)}`) } })
const shell = (page: string, intro = `<p>${lorem}</p>`) =>
  html(
    `<title>Acme</title>`,
    `<main><h1>Acme</h1>${intro}<div id="root"></div></main><script id="__NEXT_DATA__" type="application/json">${content(page)}</script>${draw}`,
  )
const junk = serve({ '/': shell('home'), '/fleet': shell('fleet'), '/prices': shell('prices') })
// an h1 and a real intro past the word count in the HTML, each page's copy drawn after hydration
const hydrated = serve({
  '/': shell('home', `<p>${words(130, 'home')}</p>`),
  '/fleet': shell('fleet', `<p>${words(130, 'fleet')}</p>`),
  '/prices': shell('prices', `<p>${words(130, 'price')}</p>`),
})
// the same shell with real-looking words on every page: the pages' own content never reaches the HTML
const sameShell = html('<title>Acme</title>', `<main><h1>Acme car rental</h1><p>${words(150, 'rent')}</p></main>`)
const repeated = serve({ '/': sameShell, '/fleet': sameShell, '/prices': sameShell })
// server-rendered pages carrying Next's flight data, as a Payload + Next 16 site serves them
const page = (title: string, prefix: string) =>
  html(`<title>${title}</title>`, `<main><h1>${title}</h1><p>${words(150, prefix)}</p></main>${flight(words(150, prefix))}`)
const good = serve({ '/': page('Acme', 'home'), '/fleet': page('Fleet', 'fleet'), '/prices': page('Prices', 'price') })
// a short page served whole, as Infinity's /tracking: an h1, one sentence and a form, the flight data beside it
const tracking = html(
  '<title>Tracking</title>',
  `<header><nav><a href="/">Home</a></nav></header><main><h1>Sledovanie zásielok</h1><p>Zadajte ID prepravy, ktoré ste od nás dostali, a zobrazíme vám aktuálne termíny vašej zásielky.</p><form><label>ID prepravy <input name="id"></label><button>Sledovať zásielku</button></form></main>${flight('Sledovanie zásielok')}`,
)
const withShort = serve({
  '/': page('Acme', 'home'),
  '/fleet': page('Fleet', 'fleet'),
  '/prices': page('Prices', 'price'),
  '/about': page('About', 'about'),
  '/blog': page('Blog', 'blog'),
  '/tracking': tracking,
})
// the same short HTML, but a script draws the page's copy after hydration
const drawn = `<script>document.querySelector('main').insertAdjacentHTML('beforeend', '<p>${words(200, 'drawn')}</p>')</script>`
const withDrawn = serve({
  '/': page('Acme', 'home'),
  '/fleet': page('Fleet', 'fleet'),
  '/prices': page('Prices', 'price'),
  '/about': page('About', 'about'),
  '/blog': page('Blog', 'blog'),
  '/tracking': tracking.replace('</body>', `${drawn}</body>`),
})
// more short pages than one visit renders: those left over can't be told from a shell
const manyShort = serve({
  '/': html(
    '<title>Acme</title>',
    `<main><h1>Acme</h1><p>${words(150, 'home')}</p></main>${['a', 'b', 'c', 'd', 'e', 'f'].map(p => `<a href="/track-${p}">${p}</a>`).join('')}`,
  ),
  ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(p => [`/track-${p}`, tracking])),
})
afterAll(async () => {
  for (const s of [junk, hydrated, repeated, good, withShort, withDrawn, manyShort]) s.stop()
  await closeBrowser()
})

describe.skipIf(!available)('server-rendered', () => {
  test('pages each serving their own content, with an RSC payload, the same to crawlers, pass', async () => {
    expect(await checkItem('ai-visibility/server-rendered', good.url('/'))).toMatchObject({ state: 'pass' })
  })

  test('a short page whose whole text is in the HTML (a tracking form) passes: a browser shows no more', async () => {
    expect(await checkItem('ai-visibility/server-rendered', withShort.url('/'))).toMatchObject({ state: 'pass' })
  })

  test("short pages a visit had no time to render are left to a person: the HTML as served can't tell them from a shell", async () => {
    const outcome = await checkItem('ai-visibility/server-rendered', manyShort.url('/'))
    expect(outcome.state).toBe('manual')
    expect(outcome.evidence).toContain('not rendered in the time a visit has, short as served: /track-')
  })

  test('junk: a short page whose copy a script draws after hydration still fails', async () => {
    const outcome = await checkItem('ai-visibility/server-rendered', withDrawn.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/tracking: 21 words of visible text in main, under 120: the content comes only with JavaScript')
  })

  test('junk: an h1 and lorem ipsum in the shell, the real content in a script, fails', async () => {
    const outcome = await checkItem('ai-visibility/server-rendered', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('the served text is filler ("Lorem ipsum")')
    expect(outcome.evidence).toContain('JavaScript draws the content')
  })

  test('junk: an h1 and an intro in the HTML, the copy drawn after hydration, fails', async () => {
    const outcome = await checkItem('ai-visibility/server-rendered', hydrated.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('of them in the HTML as served: JavaScript draws the content')
  })

  test('junk: one shell of real-looking words on every page fails', async () => {
    const outcome = await checkItem('ai-visibility/server-rendered', repeated.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('3 pages serve the same main text')
  })
})
