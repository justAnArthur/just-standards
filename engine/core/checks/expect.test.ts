import { afterAll, describe, expect, test } from 'bun:test'
import { assertValue, CHECK_HEADER, checkedSite, get } from './expect.ts'
import { setEnv } from '../env/index.ts'
import { loopback } from 'just-standards/sdk/testing/loopback'

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/loop.mp4') return new Response(new Uint8Array(1000), { headers: { 'content-type': 'video/mp4' } })
    if (path === '/big.mp4') return new Response(new Uint8Array(5000), { headers: { 'content-type': 'video/mp4' } })
    return new Response('not found', { status: 404 })
  },
})
const origin = `http://localhost:${server.port}`
afterAll(() => server.stop())

describe('assertValue', () => {
  test('a bare assertion means the value exists', async () => {
    expect(await assertValue('x', 'a', {})).toBeUndefined()
    expect(await assertValue('x', undefined, {})).toBe('x is missing')
    expect(await assertValue('x', '', {})).toBe('x is missing')
    expect(await assertValue('topics', [], {})).toBe('topics is missing')
  })

  test('text and length', async () => {
    expect(await assertValue('h', 'nosniff', { equals: 'nosniff' })).toBeUndefined()
    expect(await assertValue('h', 'NOSNIFF', { equals: 'nosniff' })).toContain('expected "nosniff"')
    expect(await assertValue('d', 'A repo.', { not_matches: '\\.$' })).toContain('matches')
    expect(await assertValue('t', 'short', { min_length: 10 })).toContain('under 10')
    expect(await assertValue('topics', ['a', 'b'], { min_length: 3 })).toContain('length 2')
  })

  test('urls and json', async () => {
    expect(await assertValue('u', '/og.png', { absolute_url: true })).toContain('not an absolute URL')
    expect(await assertValue('j', '{"@type":"Organization"}', { json: true })).toBeUndefined()
    expect(await assertValue('j', '{oops', { json: true })).toContain('not valid JSON')
  })

  test('follow fetches the value, resolved against the page', async () => {
    const video = { status: 200, content_type: 'video/mp4', max_bytes: 2000 }
    expect(await assertValue('v', '/loop.mp4', { follow: video }, origin)).toBeUndefined()
    expect(await assertValue('v', '/big.mp4', { follow: video }, origin)).toContain('over 2000')
    expect(await assertValue('v', '/missing.mp4', { follow: video }, origin)).toContain('answered 404')
  })
})

describe('http paths', () => {
  test('resolve against the asset URL, subpath included', async () => {
    const { resolve } = await import('./web/index.ts')
    expect(resolve('/', 'https://a.example')).toBe('https://a.example/')
    expect(resolve('/llms.txt', 'https://u.github.io/modo/')).toBe('https://u.github.io/modo/llms.txt')
    expect(resolve('/', 'https://u.github.io/modo')).toBe('https://u.github.io/modo/')
  })
})

describe('CHECK_BYPASS_TOKEN', () => {
  // the checked site on localhost; 127.0.0.1 on another port stands in for every other host (PSI, W3C, a third party)
  const seen: string[] = []
  const other = loopback({
    fetch(request) {
      seen.push(`other${new URL(request.url).pathname}=${request.headers.get(CHECK_HEADER) ?? ''}`)
      return new Response('elsewhere')
    },
  })
  const elsewhere = `http://127.0.0.1:${other.port}`
  const site = loopback({
    fetch(request) {
      const path = new URL(request.url).pathname
      seen.push(`site${path}=${request.headers.get(CHECK_HEADER) ?? ''}`)
      if (path === '/away') return Response.redirect(`${elsewhere}/landing`, 302)
      if (path === '/here') return Response.redirect('/', 301)
      return new Response('home')
    },
  })
  const home = `http://localhost:${site.port}`
  afterAll(() => {
    other.stop(true)
    site.stop(true)
  })

  test("get sends it to the checked site's origin, and not to another origin, a redirect to one included", async () => {
    const restore = setEnv({ CHECK_BYPASS_TOKEN: 'test-bypass-token' })
    checkedSite(`${home}/`)
    try {
      seen.length = 0
      expect(await (await get(`${home}/here`)).text()).toBe('home')
      const away = await get(`${home}/away`)
      expect(away.url).toBe(`${elsewhere}/landing`)
      expect(await away.text()).toBe('elsewhere')
      await (await get(`${elsewhere}/api`)).text()
      expect(seen).toEqual(['site/here=test-bypass-token', 'site/=test-bypass-token', 'site/away=test-bypass-token', 'other/landing=', 'other/api='])
    } finally {
      restore()
    }
  })

  test('without the token, nothing is sent', async () => {
    checkedSite(`${home}/`)
    seen.length = 0
    await (await get(`${home}/`)).text()
    expect(seen).toEqual(['site/='])
  })
})
