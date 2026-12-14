import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import altText from './check.ts'
import { manualOf } from '../../manual.ts'

const ok = site({
  '/': html(
    '',
    [
      '<img src="/car.jpg" alt="Škoda Octavia Combi, white">',
      '<img src="/line.svg" alt="">',
      '<img src="/deco.svg" role="presentation">',
      '<img src="/icon.svg" aria-hidden="true">',
      '<noscript><img src="https://px.test/tr" height="1" width="1"></noscript>',
      '<img src="https://px.test/tr2" height="1" width="1">',
      '<a href="/fleet"><img src="/van.jpg" alt=""> Vans</a>',
      '<a href="/" aria-label="Home"><img src="/logo.svg" alt=""></a>',
      '<a href="/x"><svg><title>Facebook</title></svg><img src="/x.png" alt=""></a>',
    ].join(''),
  ),
})
const bad = site({
  '/': html('', '<img src="/car.jpg"><img src="/van.jpg" alt="IMG_1234.JPG"><a href="/"><img src="/logo.svg" alt=""></a>'),
  '/b': html('', '<img src="/_next/image?url=%2Fuploads%2Fhero.webp&w=1920&q=75"><img src="/ok.jpg" alt="A van at the airport">'),
})
const junk = site({
  '/': html(
    '',
    '<img src="/a.jpg" alt="image"><img src="/b.jpg" alt="DSC01234"><img src="/uploads/sprinter-exterier-2.webp" alt="sprinter exterier 2"><img src="/c.jpg" alt="a">',
  ),
})
const pasted = site({
  '/': html('', '<img src="/1.jpg" alt="Car rental Bratislava"><img src="/2.jpg" alt="Car rental Bratislava">'),
  '/fleet': html('', '<img src="/3.jpg" alt="Car rental Bratislava"><img src="/4.jpg" alt="car rental bratislava">'),
})
afterAll(() => [ok, bad, junk, pasted].forEach(s => s.server.stop(true)))

test('alt text, decorative alt="", hidden images and tracking pixels pass', async () => {
  expect(await altText(ok.ctx())).toEqual({
    state: 'pass',
    evidence: 'every image has its own alt text or is marked decorative (8 img on 1 pages, 4 marked decorative with alt="")',
  })
})

test('a missing alt, a file name as alt, and a link that is only an unnamed image fail', async () => {
  const outcome = await altText(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: 1 of 3 img have no alt (/car.jpg)')
  expect(outcome.evidence).toContain('/: alt "IMG_1234.JPG" is a file name or placeholder')
  expect(outcome.evidence).toContain('/: 1 links hold only an image with no alt text, so they have no name (/logo.svg)')
  // Next's optimizer URL is shown as the original image
  expect(outcome.evidence).toContain('/b: 1 of 2 img have no alt (/uploads/hero.webp)')
})

test("junk: 'image', a camera's file name, the file name as words and a one-letter alt fail", async () => {
  const outcome = await altText(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: alt "image" is a file name or placeholder (and 3 more)')
})

test('junk: one alt pasted on every image across pages fails', async () => {
  expect(await altText(pasted.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('the alt "car rental bratislava" is on 4 different images'),
  })
})

describe('manual', () => {
  test('a met result still lists what a person checks: says what the image shows', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('says what the image shows')]))
  })
})
