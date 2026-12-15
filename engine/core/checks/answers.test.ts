// What one scan's checks share of an answer: a whole one, each its own copy; never an error, a refusal or a cut body.
import { afterAll, expect, test } from 'bun:test'
import { SharedAnswers } from './answers.ts'

const hits = new Map<string, number>()
const count = (path: string) => hits.get(path) ?? 0
const MB = 1_000_000

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url)
    const hit = count(pathname) + 1
    hits.set(pathname, hit)
    if (pathname === '/page') {
      const headers = new Headers({ 'content-type': 'text/html' })
      headers.append('set-cookie', 'a=1')
      headers.append('set-cookie', 'b=2')
      return new Response(`<h1>${hit}</h1>`, { headers })
    }
    if (pathname === '/from') return Response.redirect(`${new URL(request.url).origin}/page`, 302)
    if (pathname === '/flaky') return new Response('busy', { status: hit === 1 ? 503 : 200 })
    if (pathname === '/empty') return new Response(null, { status: 204, headers: { 'content-type': 'text/plain' } })
    const size = Number(searchParams.get('size'))
    return new Response(new Uint8Array(size).fill(65), { headers: { 'content-type': searchParams.get('type') ?? 'text/plain' } })
  },
})
const at = (path: string) => new URL(path, server.url).href
const lasts = (response: Response) => response.status < 500
afterAll(() => server.stop(true))

test('one request, and a response of its own for each asker: body, status, URL and every cookie', async () => {
  const answers = new SharedAnswers()
  const ask = () => answers.share({ key: 'page' }, () => fetch(at('/from')), lasts)
  const [first, second] = await Promise.all([ask(), ask()])
  const third = await ask()
  expect(count('/page')).toBe(1)
  for (const response of [first, second, third]) {
    expect(response).toBeInstanceOf(Response)
    expect([response.status, response.url, response.redirected]).toEqual([200, at('/page'), true])
    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
  }
  // one asker cancels, one writes over the bytes it read: the others still read the page
  await first.body?.cancel()
  new Uint8Array(await second.arrayBuffer()).fill(0)
  expect(await third.text()).toBe('<h1>1</h1>')
  expect(await (await ask()).text()).toBe('<h1>1</h1>')
})

test("an answer that doesn't last is its asker's alone: one that waited for it asks for itself", async () => {
  const answers = new SharedAnswers()
  const ask = () => answers.share({ key: 'flaky' }, () => fetch(at('/flaky')), lasts)
  const statuses = (await Promise.all([ask(), ask()])).map(response => response.status)
  expect(statuses).toEqual([503, 200])
  expect(count('/flaky')).toBe(2)
})

test('an error is thrown to its asker alone', async () => {
  const answers = new SharedAnswers()
  const failed = answers.share({ key: 'gone' }, () => Promise.reject(new Error('cut off')), lasts)
  const waited = answers.share({ key: 'gone' }, () => fetch(at('/empty')), lasts)
  await expect(failed).rejects.toThrow('cut off')
  expect((await waited).status).toBe(204)
})

test('a body that breaks off reads as it would have, to its asker, and is shared with nobody', async () => {
  const answers = new SharedAnswers()
  let asked = 0
  const broken = async () => {
    asked++
    const chunks = ['half a ', 'page']
    const body = new ReadableStream({
      pull(controller) {
        const chunk = chunks.shift()
        if (chunk) controller.enqueue(new TextEncoder().encode(chunk))
        else controller.error(new Error('reset'))
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/html' } })
  }
  for (let i = 1; i <= 2; i++) {
    const response = await answers.share({ key: 'broken' }, broken, lasts)
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('half a ')
    await reader.read()
    await expect(reader.read()).rejects.toThrow('reset')
    expect(asked).toBe(i)
  }
})

test('a long text or a big image reaches each asker whole, unkept', async () => {
  const answers = new SharedAnswers()
  for (const [path, size, type] of [
    ['/long', 5 * MB + 1, 'text/xml'],
    ['/big', MB + 1, 'image/png'],
  ] as const) {
    const ask = () => answers.share({ key: path }, () => fetch(at(`${path}?size=${size}&type=${type}`)), lasts)
    for (let i = 0; i < 2; i++) expect((await (await ask()).arrayBuffer()).byteLength).toBe(size)
    expect(count(path)).toBe(2)
  }
})

test('the oldest answers go when the kept bodies pass 64 MB', async () => {
  const answers = new SharedAnswers()
  const ask = (n: number) => answers.share({ key: `${n}` }, () => fetch(at(`/kept-${n}?size=${4 * MB}`)), lasts)
  for (let n = 0; n < 17; n++) await (await ask(n)).body?.cancel()
  await ask(16)
  expect(count('/kept-16')).toBe(1)
  await ask(0)
  expect(count('/kept-0')).toBe(2)
})
