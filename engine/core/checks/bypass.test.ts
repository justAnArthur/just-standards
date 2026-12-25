// A scan's own bypass secret for the site it scans: whom it goes to, and that it is read back from nowhere. The whole command, with
// every request recorded, is engine/cli/bypass.test.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { noBudget } from './budget.ts'
import { bypassed, CHECK_HEADER, checkedSite, get, headersFor, VERCEL_BYPASS_HEADER } from './expect.ts'
import { BypassError, blanked, blankedResponse, splitDetector, withBypass } from './bypass.ts'
import { scan } from './scan.ts'
import { bodyOf, showsBypass } from './web/index.ts'

const SECRET = 'a'.repeat(8) + '0123456789abcdef'

describe('whom it goes to', () => {
  test("the site's own origin, with and without www., over HTTPS only", () => {
    const carries = (url: string) => headersFor(url)?.[CHECK_HEADER] === SECRET && headersFor(url)?.[VERCEL_BYPASS_HEADER] === SECRET
    for (const site of ['https://shop.test/sk', 'http://shop.test/', 'https://www.shop.test'])
      withBypass(site, SECRET, () => {
        expect(['https://shop.test/x', 'https://www.shop.test/'].map(carries)).toEqual([true, true])
        const others = [
          'http://shop.test/',
          'https://shop.test:8443/',
          'https://api.shop.test/',
          'https://shop.test.evil.test/',
          'https://evilshop.test/',
          'data:,x',
        ]
        expect(others.filter(url => headersFor(url))).toEqual([])
      })
    expect(headersFor('https://shop.test/')).toBeUndefined()
  })

  test("two scans at once never carry each other's, nor one a workspace set", async () => {
    checkedSite('https://known.test', 'the-workspace-secret')
    expect(bypassed('https://known.test/')).toBe(true)
    const seen = (secret: string | undefined) =>
      withBypass('https://known.test', secret, async () => {
        await Bun.sleep(5)
        return headersFor('https://known.test/')?.[CHECK_HEADER]
      })
    expect(await Promise.all([seen(SECRET), seen('b'.repeat(20)), seen(undefined)])).toEqual([SECRET, 'b'.repeat(20), undefined])
    expect(bypassed('https://known.test/')).toBe(true)
  })

  test("a secret that can't be one is refused before anything is asked, and isn't said", async () => {
    for (const bad of ['short', `${SECRET}\r\nx: y`, `${SECRET} `, 'é'.repeat(20)]) {
      const error = await scan('http://127.0.0.1:9/', { bypass: bad, budget: noBudget('none') }).catch((error: Error) => error)
      expect(error).toBeInstanceOf(BypassError)
      expect((error as Error).message).not.toContain(bad.trim())
    }
  })
})

describe('reading it back', () => {
  const server = loopback({
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (pathname === '/away') return new Response(null, { status: 302, headers: { location: `/?said=${SECRET}` } })
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          // cut inside the secret, at every place it can be
          for (const part of [
            `<p>${SECRET.slice(0, 9)}`,
            SECRET.slice(9, 10),
            `${SECRET.slice(10)}</p>`,
            'é',
            ` ${searchParams.get('said') ?? 'nothing'} end`,
          ]) {
            controller.enqueue(new TextEncoder().encode(part))
            await Bun.sleep(2)
          }
          controller.close()
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/html', 'x-echo': `you sent ${SECRET}`, 'set-cookie': `seen=${SECRET}` } })
    },
  })
  const url = `http://localhost:${server.port}`
  afterAll(() => server.stop(true))
  const stars = '*'.repeat(SECRET.length)

  test('a page that shows its request headers is read with the secret blanked, in its body, its headers and its address', async () => {
    await withBypass(url, SECRET, async () => {
      const response = await get(`${url}/`)
      expect(await response.text()).toBe(`<p>${stars}</p>é nothing end`)
      expect([response.headers.get('x-echo'), ...response.headers.getSetCookie()]).toEqual([`you sent ${stars}`, `seen=${stars}`])
      const away = await get(`${url}/away`)
      expect(away.url).toBe(`${url}/?said=${stars}`)
      // nor is it sent on in the address the site wrote it into
      expect(await away.text()).toContain(` ${stars} end`)
    })
  })

  test('a part of it is blanked too, cut short or split over chunks, and as much as it shows is kept of the rest', async () => {
    await withBypass(url, SECRET, async () => {
      const shown = `before ${SECRET.slice(0, 15)}… and ${SECRET.slice(-13)} or ${SECRET.slice(0, 11)} after`
      const hidden = `before ${'*'.repeat(15)}… and ${'*'.repeat(13)} or ${SECRET.slice(0, 11)} after`
      expect(blanked(shown)).toBe(hidden)
      for (const size of [1, 2, 7, 11, 12, 13, 30, 500]) {
        const bytes = new TextEncoder().encode(shown)
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size))
            controller.close()
          },
        })
        expect(await blankedResponse(new Response(body)).text()).toBe(hidden)
      }
    })
  })

  test("a status no Response can be made with, some hosts' answer to a bot, is still the answer", () => {
    const odd = Object.defineProperty(new Response('no'), 'status', { value: 999 })
    const read = withBypass(url, SECRET, () => blankedResponse(odd))
    expect([read.status, read.ok]).toEqual([999, false])
  })

  test("a page that can't be read counts as showing it: nothing of it is kept", async () => {
    type Seen = Parameters<typeof showsBypass>[0]
    const frame = (read: () => Promise<unknown>, detached = false) => ({
      url: () => 'https://shop.test/',
      content: async () => '<p>Cars</p>',
      evaluate: read,
      isDetached: () => detached,
    })
    const fine = frame(async () => ({ markup: [], texts: ['Cars'] }))
    const broken = async () => Promise.reject(new Error('gone'))
    const why = (...frames: object[]) => withBypass(url, SECRET, () => showsBypass({ url: () => url, frames: () => frames } as unknown as Seen))
    expect(await why(fine)).toBeUndefined()
    expect(await why(frame(broken))).toContain("couldn't be read")
    expect(await why(fine, frame(broken))).toContain("couldn't be read")
    // a frame the page has taken out shows nothing any more
    expect(await why(fine, frame(broken, true))).toBeUndefined()
    expect(await why(frame(async () => ({ markup: [], texts: [[...SECRET].join('\n')] })))).toContain('shows its visitors')
    expect(await showsBypass({ url: () => url, frames: () => [frame(broken)] } as unknown as Seen)).toBeUndefined()
  })

  test('split by a line break, or by one written as an escape, it is still shown', () => {
    const [start, end] = [SECRET.slice(0, 11), SECRET.slice(11, 22)]
    withBypass(url, SECRET, () => {
      const shows = splitDetector()
      for (const between of ['\n', '\\n', '\\r\\n', ' ', '</b><b>'.replace(/[a-z]/g, '')])
        expect([between, shows(`by ${start}${between}${end}.`)]).toEqual([between, true])
      expect(shows(`by ${start} and then ${end}`)).toBe(false)
    })
  })

  test('a body is read whole or said to be unread', () => {
    const bytes = (text: string) => ({ bytes: Buffer.from(text).toString('base64') })
    expect(bodyOf({})).toBe('')
    expect(bodyOf({ hasPostData: true, postData: 'a=b' })).toBe('a=b')
    expect(bodyOf({ hasPostData: true, postData: 'a', postDataEntries: [bytes('a'), bytes('b')] })).toBe('ab')
    expect(bodyOf({ hasPostData: true })).toBeUndefined()
    expect(bodyOf({ hasPostData: true, postData: 'a', postDataEntries: [bytes('a'), {}] })).toBeUndefined()
  })

  test('without a secret an answer is handed on as it is', () => {
    const response = new Response(SECRET)
    expect(withBypass(url, undefined, () => blankedResponse(response))).toBe(response)
    expect(blankedResponse(response)).toBe(response)
  })
})
