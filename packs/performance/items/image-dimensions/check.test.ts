import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(90_000)
const available = await browserAvailable('performance/image-dimensions')

const png = await Bun.file(`${import.meta.dir}/../../../../.github/assets/brand/icon-1024.png`).bytes()
const image = () => new Response(png, { headers: { 'content-type': 'image/png' } })
const css =
  '<style>.w{width:100%;aspect-ratio:1/1}.box{width:200px;height:200px}#logo{width:120px;height:40px}main>img:first-child{width:100%;aspect-ratio:3/2}.fill{position:absolute;inset:0;width:100%;height:100%}</style>'
const sized = html(
  `<main><h1>Cars</h1><img src="/a.png" width="300" height="300" style="width:100%;height:auto" alt="A"><img class="w" src="/b.png" alt="B"><img class="box" src="/c.png" alt="C"><img id="logo" src="/f.png" alt="F"><div style="position:relative;height:200px"><img class="fill" src="/d.png" alt="D"></div></main>`,
  css,
)
// the cheap fix: the home page's images sized, the post template's not, and that one lazy and below the fold
const post = html(`<main><h1>Post</h1><div style="height:2000px"></div><img src="/e.png" loading="lazy" style="width:100%" alt="E"></main>`, css)
const assets = Object.fromEntries(['/a.png', '/b.png', '/c.png', '/d.png', '/e.png', '/f.png'].map(path => [path, image]))
const none = serve({ '/': html('<main><h1>Cars</h1><p>Text only.</p></main>') })
const junk = serve({ '/': sized, '/post': post, '/fleet': sized, ...assets })
const good = serve({ '/': sized, '/post': sized, '/fleet': sized, ...assets })
afterAll(async () => {
  none.stop()
  junk.stop()
  good.stop()
  await closeBrowser()
})

describe.skipIf(!available)('image-dimensions', () => {
  test('attributes, CSS width with aspect-ratio, CSS width and height pass; an absolute image is out of the flow', async () => {
    // four of five images on each page (one sized by its id): the absolute one moves nothing when it loads
    expect(await checkItem('performance/image-dimensions', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('12 images on 3 pages, each with its width and height reserved'),
    })
  })
  test('a page with no images is not applicable', async () => {
    expect(await checkItem('performance/image-dimensions', none.url('/'))).toMatchObject({ state: 'na' })
  })
  test('junk: a lazy image below the fold on a template, with only a CSS width, fails', async () => {
    const outcome = await checkItem('performance/image-dimensions', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('1 image with no width and height reserved')
    expect(outcome.evidence).toContain('/e.png')
    expect(outcome.evidence).toContain('on /post)')
  })
})
