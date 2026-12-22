import { expect, test } from 'bun:test'
import { crawl } from './crawl.ts'

const serve = (port: number, title: string) =>
  Bun.serve({
    port,
    fetch: request =>
      new URL(request.url).pathname === '/'
        ? new Response(`<!doctype html><title>${title}</title>`, { headers: { 'content-type': 'text/html' } })
        : new Response('not found', { status: 404 }),
  })

test('a second site on the port of a stopped one, outside a scan, is crawled afresh', async () => {
  const first = serve(0, 'First')
  const port = first.port as number
  const base = `http://localhost:${port}`
  expect((await crawl(base, 1))[0]?.html).toContain('First')
  first.stop(true)
  const second = serve(port, 'Second')
  try {
    expect((await crawl(base, 1))[0]?.html).toContain('Second')
  } finally {
    second.stop(true)
  }
})
