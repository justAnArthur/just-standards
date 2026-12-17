import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { heavyPng } from '../../fixture.ts'
import { namedIn } from './check.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('performance/lcp-image')

const png = heavyPng()
const image = () => new Response(png, { headers: { 'content-type': 'image/png' } })
const hero = (attrs: string) => html(`<main><img src="/hero.png" ${attrs} alt="A car" width="390" height="390"><p>Rent a car.</p></main>`)
const site = serve({
  '/': hero('fetchpriority="high"'),
  '/lazy/': hero('loading="lazy"'),
  // the cheap fix: the <img> is added by a script after load, so it has no loading attribute to find
  '/scripted/': html(
    '<main id="m"><p>Rent a car.</p></main><script>const i = new Image(390, 390); i.src = "/hero.png"; i.alt = "A car"; document.getElementById("m").prepend(i)</script>',
  ),
  '/background/': html('<main><div style="width:390px;height:390px;background:url(/hero.png)"></div><p>Rent a car.</p></main>'),
  '/preloaded/': html(
    '<main><div style="width:390px;height:390px;background:url(/hero.png)"></div><p>Rent a car.</p></main>',
    '<link rel="preload" as="image" href="/hero.png" fetchpriority="high">',
  ),
  '/text/': html(`<main><h1>Rent a car</h1><p>${'Cars for every trip, picked up at the airport. '.repeat(20)}</p></main>`),
  '/hero.png': image,
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('lcp-image', () => {
  test('an <img> in the HTML, eager, with fetchpriority passes', async () => {
    expect(await checkItem('performance/lcp-image', site.url('/'))).toEqual({
      state: 'pass',
      evidence: '/: the LCP image /hero.png is in the HTML as served, not lazy, fetchpriority="high" (/; mobile)',
    })
  })
  test('a lazy-loaded LCP image fails', async () => {
    const outcome = await checkItem('performance/lcp-image', site.url('/lazy/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('it is lazy-loaded')
  })
  test('junk: an <img> added by a script, though not lazy, fails', async () => {
    const outcome = await checkItem('performance/lcp-image', site.url('/scripted/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('the HTML as served names it in no <img> src or srcset and no preload, so the browser finds it late')
  })
  test('a CSS background fails, and passes once it is preloaded', async () => {
    expect(await checkItem('performance/lcp-image', site.url('/background/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('background') })
    expect(await checkItem('performance/lcp-image', site.url('/preloaded/'))).toMatchObject({ state: 'pass' })
  })
  test('a page whose largest content is text is not applicable', async () => {
    expect(await checkItem('performance/lcp-image', site.url('/text/'))).toMatchObject({ state: 'na' })
  })
})

test('srcset candidates and preloads count as named; &amp; is decoded', () => {
  const named = namedIn(
    '<img srcset="/_next/image?url=%2Fa.jpg&amp;w=640 640w, /_next/image?url=%2Fa.jpg&amp;w=1080 1080w"><link rel=preload href="/b.png">',
    'https://a.test/',
  )
  expect(named.has('https://a.test/_next/image?url=%2Fa.jpg&w=1080')).toBe(true)
  expect(named.has('https://a.test/b.png')).toBe(true)
})

test('an unquoted src counts as named, as the preload scanner reads it', () => {
  const named = namedIn('<img src=/hero.jpg alt=Hero><img srcset=/small.jpg>', 'https://a.test/')
  expect(named.has('https://a.test/hero.jpg')).toBe(true)
  expect(named.has('https://a.test/small.jpg')).toBe(true)
})

test('a srcset with no space after its commas names every candidate (www.sme.sk, 2026-12-12)', () => {
  const named = namedIn(
    '<link rel="preload" as="image" imagesrcset="https://i.test/w150/a.jpg 150w,https://i.test/w660/a.jpg 660w"><img srcset="https://i.test/w300/b.jpg 300w,https://i.test/w660/b.jpg 660w">',
    'https://a.test/',
  )
  expect(named.has('https://i.test/w660/a.jpg')).toBe(true)
  expect(named.has('https://i.test/w660/b.jpg')).toBe(true)
})

test('a relative src is the URL the browser loads: against the <base>', () => {
  expect(namedIn('<base href="/"><img src="img/hero.jpg">', 'https://a.test/en/cars').has('https://a.test/img/hero.jpg')).toBe(true)
})
