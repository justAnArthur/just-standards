import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(90_000)
const available = await browserAvailable('content/no-console-errors')

const quiet = html('<main><h1>Fine</h1></main>')
// an error that only happens once the visitor scrolls the section into view
const onScroll = html(
  `<main><h1>Gallery</h1><div style="height:3000px"></div><section id="g">Gallery</section></main>
   <script>new IntersectionObserver(e => { if (e[0].isIntersecting) gallery.open() }).observe(document.getElementById('g'))</script>`,
)
// the cheap fix: the home page is quiet, the booking template still throws and loses an image
const junk = serve({
  '/': quiet,
  '/booking': html('<main><h1>Book</h1><img src="/missing.png" alt=""></main><script>undefinedFunction()</script>'),
  '/fleet': quiet,
})
const scrolled = serve({ '/': onScroll })
const rejected = serve({ '/': html('<main><h1>Hi</h1></main><script>Promise.reject(new Error("booking API down"))</script>') })
const good = serve({ '/': quiet, '/booking': quiet, '/fleet': quiet })
afterAll(async () => {
  for (const site of [junk, scrolled, rejected, good]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('no-console-errors', () => {
  test('junk: a quiet home page does not hide the errors of a template behind it', async () => {
    const outcome = await checkItem('content/no-console-errors', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/booking: 2 console errors')
    expect(outcome.evidence).toContain('/missing.png')
    expect(outcome.evidence).toContain('Uncaught ReferenceError')
  })
  test('junk: an error that only fires once the page is scrolled fails', async () => {
    expect(await checkItem('content/no-console-errors', scrolled.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('gallery'),
    })
  })
  test('an unhandled promise rejection fails', async () => {
    expect(await checkItem('content/no-console-errors', rejected.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('booking API down'),
    })
  })
  test('quiet pages pass', async () => {
    expect(await checkItem('content/no-console-errors', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no console errors') })
  })
})
