import { expect, test } from 'bun:test'
import { streamed } from './html.ts'

const swap = (b: string, s: string) => `<script>$RC("${b}","${s}")</script>`

test('a completed boundary replaces its fallback with the streamed content', () => {
  const html = `<body><header>Nav</header><!--$?--><template id="B:0"></template><p>Loading…</p><!--/$--><footer>F</footer><div hidden id="S:0"><main><div><h1>Rent a car</h1></div></main></div>${swap('B:0', 'S:0')}</body>`
  const out = streamed(html)
  expect(out).toContain('<header>Nav</header><!--$--><main><div><h1>Rent a car</h1></div></main><!--/$--><footer>F</footer>')
  expect(out).not.toContain('Loading…')
  expect(out).not.toContain('hidden id="S:0"')
})

test('a nested boundary inside the fallback goes with it; a segment fills its placeholder', () => {
  const html = `<!--$?--><template id="B:1"></template><!--$--><i>skeleton</i><!--/$--><!--/$--><div hidden id="S:1"><section>A<template id="P:2"></template></section></div>${swap('B:1', 'S:1')}<div hidden id="S:2"><b>late part</b></div><script>$RS("S:2","P:2")</script>`
  const out = streamed(html)
  expect(out).toContain('<!--$--><section>A<b>late part</b></section><!--/$-->')
  expect(out).not.toContain('skeleton')
})

test('junk: a hidden div with no swap in the response stays hidden, and a fallback with no content stays', () => {
  const html = `<!--$?--><template id="B:0"></template><p>Loading…</p><!--/$--><div hidden id="S:9"><h1>Never shown</h1></div>`
  expect(streamed(html)).toBe(html)
})

test('a page without streaming is untouched', () => {
  const html = '<html><body><h1>Static</h1><div hidden>tooltip</div></body></html>'
  expect(streamed(html)).toBe(html)
})

test("junk: a checked site behind Vercel's sign-in is an error, never graded; a redirect handled by hand still sees its 3xx", async () => {
  const { checkedSite, get } = await import('../expect.ts')
  const server = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?url=x' } }) })
  try {
    const site = `http://localhost:${server.port}/`
    checkedSite(site)
    expect((await get(site, { redirect: 'manual' })).status).toBe(302)
  } finally {
    server.stop(true)
  }
})

test('junk: div tags and swap calls inside scripts are text, not markup', () => {
  const html = `<!--$?--><template id="B:0"></template><p>Loading…</p><!--/$--><footer>F</footer><div hidden id="S:0"><main>A<script>var s="</div><div class=x>"</script><b>tail</b></main></div>${swap('B:0', 'S:0')}`
  const out = streamed(html)
  expect(out).toContain('<!--$--><main>A<script>var s="</div><div class=x>"</script><b>tail</b></main><!--/$--><footer>F</footer>')
  expect(out).not.toContain('hidden id="S:0"')
})

test("junk: a swap in a script the browser doesn't run, or in page text, reveals nothing", () => {
  for (const carrier of ['<script type="text/plain">$RC("B:0","S:0")</script>', '<code>$RC("B:0","S:0")</code>', '<!-- $RC("B:0","S:0") -->']) {
    const html = `<!--$?--><template id="B:0"></template><p>Loading…</p><!--/$--><div hidden id="S:0"><h1>Spam never shown</h1></div>${carrier}`
    expect(streamed(html)).toBe(html)
  }
})

test('a custom element named div-something is not a div', () => {
  const html = `<!--$?--><template id="B:0"></template><!--/$--><div hidden id="S:0"><div-card>x</div-card><p>y</p></div>${swap('B:0', 'S:0')}`
  expect(streamed(html)).toBe('<!--$--><div-card>x</div-card><p>y</p><!--/$-->' + swap('B:0', 'S:0'))
})

test('junk: custom elements named like raw-text tags are markup; an unclosed raw-text tag stays cheap', () => {
  const html = `<template-list><!--$?--><template id="B:0"></template><p>Loading</p><!--/$--></template-list><div hidden id="S:0"><p>real</p></div>${swap('B:0', 'S:0')}`
  expect(streamed(html)).toBe(`<template-list><!--$--><p>real</p><!--/$--></template-list>${swap('B:0', 'S:0')}`)
  const many = `${'<title-bar>x</title-bar>'.repeat(3000)}${Array.from({ length: 200 }, (_, n) => `<!--$?--><template id="B:${n}"></template><i>f</i><!--/$--><div hidden id="S:${n}"><p>${n}</p></div>${swap(`B:${n}`, `S:${n}`)}`).join('')}`
  const started = performance.now()
  expect(streamed(many)).toContain('<!--$--><p>199</p><!--/$-->')
  expect(performance.now() - started).toBeLessThan(500)
})

test('a boundary waiting on stylesheets ($RR) completes; only the boundary right before its template is replaced', () => {
  const html = `<!--$?--><p>earlier</p><!--/$--><!--$?--><template id="B:0"></template><i>f</i><!--/$--><div hidden id="S:0"><p>done</p></div><script>$RR("B:0","S:0",[["/a.css","x"]])</script>`
  expect(streamed(html)).toBe('<!--$?--><p>earlier</p><!--/$--><!--$--><p>done</p><!--/$--><script>$RR("B:0","S:0",[["/a.css","x"]])</script>')
})

test('junk: noscript text is not markup', () => {
  const html = `<!--$?--><template id="B:0"></template><!--/$--><div hidden id="S:0"><p>a</p><noscript></div></noscript><p>b</p></div>${swap('B:0', 'S:0')}`
  expect(streamed(html)).toBe(`<!--$--><p>a</p><noscript></div></noscript><p>b</p><!--/$-->${swap('B:0', 'S:0')}`)
})

test('a line break inside a selected element reads as a space', async () => {
  const { select } = await import('./html.ts')
  const [h1] = await select('<h1>Slovensko aj Európa<br/><span>vlastným tempom</span></h1>', 'h1, meta[name="a,b"]')
  expect(h1?.text).toBe('Slovensko aj Európa vlastným tempom')
})

test('a closed panel with hidden="until-found" is page text; plain hidden is not', async () => {
  const { visibleText } = await import('./text.ts')
  const text = await visibleText('<body><div hidden="until-found"><p>Answer one</p></div><div hidden><p>Answer two</p></div></body>')
  expect(text).toContain('Answer one')
  expect(text).not.toContain('Answer two')
})

test('block elements end a word: text either side of a block, on its start or end tag, reads as two words', async () => {
  const { visibleText } = await import('./text.ts')
  // the Guardian's byline is followed by its dateline in a <details>; a figure's caption ends where the next paragraph starts
  expect(await visibleText('<address><a rel="author">Matt Fidler</a></address><details><summary>Thu 10 Dec</summary></details>')).toBe('Matt Fidler Thu 10 Dec')
  expect(await visibleText('<figure><img alt=""><figcaption>Photograph: AP</figcaption></figure>Jim Powell')).toBe('Photograph: AP Jim Powell')
  expect(await visibleText('<p>One</p>two<ul><li>three</li></ul>four<b>five</b>')).toBe('One two three fourfive')
})

test('text after a hidden block still reads once the block closes', async () => {
  const { visibleText } = await import('./text.ts')
  expect(await visibleText('<div aria-hidden="true"><p>icon</p></div><p>Jim Powell</p><section hidden>x</section>after')).toBe('Jim Powell after')
})
