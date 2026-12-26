import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { toolProblems } from '../../agent-tools.ts'

// each site is loaded twice, and given two seconds to offer its tools
setDefaultTimeout(60_000)
const hasBrowser = await browserAvailable('webmcp')
const tool = `name: 'find_car', execute: () => fetch('/called')`
const said = `description: 'Finds a car for hire by date', inputSchema: { type: 'object', properties: {} }`
const served: ReturnType<typeof serve>[] = []
const run = async (body: string) => {
  const site = serve({ '/': html(`<main><h1>Acme</h1>${body}</main>`) })
  served.push(site)
  return checkItem('ai-visibility/webmcp', site.url())
}
afterAll(() => served.forEach(site => site.stop()))

describe.if(hasBrowser)('in a browser', () => {
  test('tools of Chrome’s entry point, of the draft’s and of a form are met', async () => {
    expect((await run(`<script>if ('modelContext' in document) document.modelContext.registerTool({ ${tool}, ${said} })</script>`)).state).toBe('pass')
    expect((await run(`<script>window.toolManager?.registerTool({ ${tool}, naturalLanguageProperties: { ${said}, outputSchema: {} } })</script>`)).state).toBe(
      'pass',
    )
    expect((await run('<form toolname="find_car" tooldescription="Finds a car for hire by date"><label>Date <input name="date"></label></form>')).state).toBe(
      'pass',
    )
  })
  test('a page without tools owes none, nor does one that took them back', async () => {
    expect((await run('<form><label>Date <input name="date"></label></form>')).state).toBe('na')
    expect(
      (
        await run(
          `<script>const gone = new AbortController(); document.modelContext?.registerTool({ ${tool} }, { signal: gone.signal }); gone.abort()</script>`,
        )
      ).state,
    ).toBe('na')
  })
  test('junk: a tool that says nothing of itself is not met', async () => {
    expect((await run(`<script>document.modelContext?.registerTool({ ${tool} })</script>`)).state).toBe('fail')
    expect((await run('<form toolname="find_car" tooldescription=" "></form>')).state).toBe('fail')
  })
})
test('a tool has a name to call, a description that isn’t it, and a schema of an object', () => {
  const good = { name: 'a.b-c_1', description: 'Finds a car', inputSchema: { type: 'object' } }
  expect(toolProblems([good])).toEqual([])
  expect(toolProblems([good, good])).toEqual(['"a.b-c_1" is offered twice'])
  expect(toolProblems([{ ...good, name: 'find car' }])).toHaveLength(1)
  expect(toolProblems([{ ...good, description: 'A B C 1' }])).toHaveLength(1)
  expect(toolProblems([{ ...good, inputSchema: { type: 'string' } }, null])).toHaveLength(2)
})
