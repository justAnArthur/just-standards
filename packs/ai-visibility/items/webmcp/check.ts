import type { Context, Outcome, Visit } from 'just-standards/sdk'
import type { DomDocument } from 'just-standards/sdk/dom'
import type { Page } from 'playwright-core'
import { pagesFound } from 'just-standards/sdk/links'
import { some } from 'just-standards/sdk/site'
import { toolProblems } from '../../agent-tools.ts'

declare const document: DomDocument

/** How long a page may take after it loaded to offer its tools. */
const SETTLE_MS = 2_000

/** A tool as the page offers it; `form` for one written as attributes of a form. */
export interface Offered {
  name?: unknown
  description?: unknown
  inputSchema?: unknown
  form?: boolean
}

interface Recorder {
  __standardsTools?: Offered[]
}

/**
 * Runs in the page before its own scripts: stands in for the browser's WebMCP and notes what is registered, running none
 * of it. Both entry points: `document.modelContext`, Chrome's, and `window.toolManager`, the draft's of December 2026.
 */
function record() {
  const page = globalThis as unknown as Recorder & { document: object; navigator: object }
  const tools: Offered[] = (page.__standardsTools = [])
  const plain = (value: unknown) => {
    try {
      return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown)
    } catch {
      return undefined
    }
  }
  const note = (tool: Record<string, unknown> | undefined, options?: { signal?: AbortSignal }) => {
    const said = (tool?.naturalLanguageProperties ?? tool ?? {}) as Record<string, unknown>
    const offered: Offered = { name: plain(tool?.name), description: plain(said.description), inputSchema: plain(said.inputSchema) }
    tools.push(offered)
    // a page that draws itself twice takes its first tools back
    const withdraw = () => void (tools.includes(offered) && tools.splice(tools.indexOf(offered), 1))
    if (options?.signal?.aborted) withdraw()
    options?.signal?.addEventListener('abort', withdraw)
    return withdraw
  }
  const manager = Object.assign(new EventTarget(), {
    registerTool: (tool: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      note(tool, options)
      return Promise.resolve()
    },
    unregisterTool: (name: string) => {
      const index = tools.findIndex(tool => tool.name === name)
      if (index >= 0) tools.splice(index, 1)
    },
    provideContext: (context?: { tools?: Record<string, unknown>[] }) => {
      tools.length = 0
      for (const tool of context?.tools ?? []) note(tool)
    },
    clearContext: () => void (tools.length = 0),
    getTools: () => Promise.resolve([]),
    waitForToolsUntil: () => {},
  })
  for (const [holder, name] of [
    [page.document, 'modelContext'],
    [page.navigator, 'modelContext'],
    [page, 'toolManager'],
  ] as const)
    Object.defineProperty(holder, name, { value: manager, configurable: true })
}

/** Loads the page once more with the recorder in place, and reads what it offered, forms with tool attributes included. */
export async function probe(page: Page): Promise<Offered[]> {
  await page.addInitScript(record)
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(SETTLE_MS)
  return page.evaluate(() => [
    ...((globalThis as unknown as Recorder).__standardsTools ?? []),
    ...[...document.querySelectorAll('form[toolname], form[tooldescription]')].map(form => ({
      name: form.getAttribute('toolname') ?? '',
      description: form.getAttribute('tooldescription') ?? '',
      form: true,
    })),
  ])
}

/** Tools a page offers an agent in the visitor's browser say what they do and what they take; a page without any owes none. */
export default async function webmcp(visits: Visit[], _: Context): Promise<Outcome> {
  const offered = visits.flatMap(visit => (visit.probe as Offered[] | undefined) ?? [])
  if (!offered.length) return { state: 'na', evidence: 'the home page offers no tools to an agent in the browser (WebMCP)' }
  // the browser makes a form's schema from its fields
  const problems = toolProblems(offered.map(({ form, ...tool }) => (form ? { ...tool, inputSchema: { type: 'object' } } : tool)))
  if (problems.length)
    return {
      state: 'fail',
      evidence: `the home page offers AI agents ${offered.length} tools, and not all can be used as they are: ${some(problems, 4)}`,
      ...pagesFound(visits.map(({ url }) => ({ page: { url } }))),
    }
  return {
    state: 'pass',
    evidence: `the home page offers ${offered.length} tools (${some(
      offered.map(({ name }) => String(name)),
      5,
      ', ',
    )}), each with a description and what it takes`,
  }
}
