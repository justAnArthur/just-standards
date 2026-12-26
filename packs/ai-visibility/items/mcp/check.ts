import { type Context, get, type Outcome } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { linksOf, type PageProblem, pagesFound } from 'just-standards/sdk/links'
import { homePage, some } from 'just-standards/sdk/site'
import { ardEntries, catalogsOf } from '../../catalogs.ts'
import { toolProblems } from '../../agent-tools.ts'
import { answered, isRecord, json, partsOf, read, sameSite, textOf } from '../../read.ts'

const CURRENT = '2026-07-28'
/** The last revision that opens with a handshake: what a server that doesn't know the current one speaks. */
const HANDSHAKE = '2025-11-25'
const MAX_EVENT = 2_000_000
const CLIENT = { name: 'just-standards', version: '1' }

interface Endpoint {
  url: string
  /** a catalog says it is an MCP server; a link's address only looks like one's */
  declared: boolean
}

/** The addresses of MCP servers a catalog entry's card names, or the entry's own address when it isn't a card. */
async function fromCard(url: string): Promise<string[]> {
  const answer = await read(url)
  const card = answered(answer) && answer.status === 200 ? json(answer.body) : undefined
  const remotes = isRecord(card) && Array.isArray(card.remotes) ? card.remotes.filter(isRecord) : []
  const named = remotes.flatMap(({ url: remote }) => (typeof remote === 'string' && URL.canParse(remote, url) ? [new URL(remote, url).href] : []))
  return named.length ? named : [url]
}

/** The MCP servers the site offers: those its catalogs list, else links of its home page or llms.txt to an address that ends in /mcp. */
async function endpointsOf(home: string, html: string): Promise<Endpoint[]> {
  const found = new Map<string, Endpoint>()
  const { catalogs } = await catalogsOf(home)
  for (const catalog of catalogs) {
    for (const entry of ardEntries(catalog.value)) {
      if (typeof entry.type !== 'string' || !/\bmcp\b/i.test(entry.type)) continue
      const data = isRecord(entry.data) && Array.isArray(entry.data.remotes) ? entry.data.remotes.filter(isRecord).map(({ url }) => url) : []
      const urls = typeof entry.url === 'string' && URL.canParse(entry.url, catalog.url) ? await fromCard(new URL(entry.url, catalog.url).href) : data
      for (const url of urls) if (typeof url === 'string' && URL.canParse(url)) found.set(url, { url, declared: true })
    }
  }
  const llms = await read(new URL('/llms.txt', home).href)
  const listed =
    answered(llms) && llms.status === 200 && !/html/.test(llms.type) ? [...llms.body.matchAll(/https?:\/\/[^\s)<>"'`\]]+/g)].map(([url]) => url) : []
  for (const href of [...(await linksOf(html, home)).map(link => link.href), ...listed]) {
    if (URL.canParse(href) && sameSite(href, home) && /\/mcp\/?$/.test(new URL(href).pathname) && !found.has(href))
      found.set(href, { url: href, declared: false })
  }
  return [...found.values()]
}

/** The JSON-RPC message with `id` in an answer: its JSON, or an event of its stream, which a server may hold open. */
async function messageOf(response: Response, id: number) {
  const pick = (body: string) => {
    const value = json(body)
    return [value].flat().find((message): message is Record<string, unknown> => isRecord(message) && message.id === id)
  }
  if (!/event-stream/i.test(response.headers.get('content-type') ?? '')) return pick(await textOf(response))
  // only the event that isn't finished is kept
  let rest = ''
  for await (const part of partsOf(response)) {
    const events = (rest + part).split(/\r?\n\r?\n/)
    rest = events.pop() ?? ''
    if (rest.length > MAX_EVENT) return undefined
    for (const event of events) {
      const message = pick(dataOf(event))
      if (message) return message
    }
  }
  return pick(dataOf(rest))
}

/** The data of one server-sent event. */
const dataOf = (event: string) =>
  event
    .split(/\r?\n/)
    .filter(line => line.startsWith('data:'))
    .map(line => line.slice(5).trimStart())
    .join('\n')

type Said =
  | { tools: unknown[] }
  /** `asks`: the way MCP has a server ask, by naming how */
  | { signIn: true; asks: boolean }
  | { shut: string; reason: 'refused' | 'unavailable' }
  /** `spoke`: it answered as an MCP server does, only not with its tools */
  | { problem: string; spoke: boolean }

/** Asks a server for its tools and nothing else: by the current revision, then with the handshake older servers wait for. */
export async function toolsOf(url: string): Promise<Said> {
  const post = (body: Record<string, unknown>, headers: Record<string, string>) =>
    get(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    })
  const settled = (response: Response): Said | undefined => {
    const shut = challenged(response)
    if (shut) return { shut, reason: 'refused' }
    if (response.status >= 500) return { shut: `it answers ${response.status}, a server error`, reason: 'unavailable' }
    if (response.status === 401 || (response.status === 403 && response.headers.has('www-authenticate')))
      return { signIn: true, asks: response.headers.has('www-authenticate') }
  }
  const listOf = (message: Record<string, unknown> | undefined) =>
    isRecord(message?.result) && Array.isArray(message.result.tools) ? { tools: message.result.tools as unknown[] } : undefined

  const meta = {
    'io.modelcontextprotocol/protocolVersion': CURRENT,
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': CLIENT,
  }
  const direct = await post({ id: 1, method: 'tools/list', params: { _meta: meta } }, { 'mcp-protocol-version': CURRENT, 'mcp-method': 'tools/list' })
  const early = settled(direct)
  if (early) {
    await direct.body?.cancel()
    return early
  }
  const first = await messageOf(direct, 1)
  const now = listOf(first)
  if (now) return now

  const opened = await post(
    { id: 2, method: 'initialize', params: { protocolVersion: HANDSHAKE, capabilities: {}, clientInfo: CLIENT } },
    { 'mcp-protocol-version': HANDSHAKE },
  )
  const later = settled(opened)
  if (later) {
    await opened.body?.cancel()
    return later
  }
  const hello = await messageOf(opened, 2)
  if (!isRecord(hello?.result)) return { problem: `answers ${opened.status} to initialize without a result`, spoke: !!first || !!hello }
  const version = typeof hello.result.protocolVersion === 'string' ? hello.result.protocolVersion : HANDSHAKE
  const session = opened.headers.get('mcp-session-id')
  const headers = { 'mcp-protocol-version': version, ...(session ? { 'mcp-session-id': session } : {}) }
  try {
    await (await post({ method: 'notifications/initialized' }, headers)).body?.cancel()
    const listed = await post({ id: 3, method: 'tools/list', params: {} }, headers)
    const wall = settled(listed)
    if (wall) {
      await listed.body?.cancel()
      return wall
    }
    const tools = listOf(await messageOf(listed, 3))
    if (tools) return tools
    // a server may offer only resources or prompts
    if (isRecord(hello.result.capabilities) && !('tools' in hello.result.capabilities)) return { tools: [] }
    return { problem: `opens a session and answers ${listed.status} to tools/list without a list`, spoke: true }
  } finally {
    // what was opened is closed; a server may refuse that
    if (session)
      await get(url, { method: 'DELETE', headers }).then(
        response => response.body?.cancel(),
        () => {},
      )
  }
}

/**
 * Where a site offers an MCP server, a client that knows only its address can connect, and each tool says what it does and
 * what it takes. No tool is called. A server that asks for a sign-in first is met as far as it can be seen.
 */
export default async function mcp(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const home = response.url || (ctx.asset.url as string)
  const endpoints = await endpointsOf(home, await response.text())
  const none: Outcome = { state: 'na', evidence: 'the site names no MCP server of its own: not in a catalog for agents, llms.txt or a link of the home page' }
  if (!endpoints.length) return none
  const problems: PageProblem[] = []
  const hold = (url: string, said: string) => problems.push({ page: { url }, said: `${url} ${said}` })
  const met: string[] = []
  for (const { url, declared } of endpoints.slice(0, 3)) {
    let said: Said
    try {
      said = await toolsOf(url)
    } catch (error) {
      return { state: 'error', evidence: `${url} did not answer (${(error as Error).message})` }
    }
    if ('shut' in said) return { state: 'error', reason: said.reason, evidence: `${url} couldn't be asked: ${said.shut}` }
    if ('signIn' in said) {
      // any page behind a login answers so: only a server that was named one, or asks as one, counts
      if (declared || said.asks) met.push(`${url} asks for a sign-in before it lists its tools`)
    } else if ('tools' in said) {
      const wrong = toolProblems(said.tools)
      if (wrong.length) hold(url, `offers tools an assistant can't use as they are: ${some(wrong, 4)}`)
      else
        met.push(said.tools.length ? `${url} lists ${said.tools.length} tools, each with a description and what it takes` : `${url} answers, and has no tools`)
    }
    // a page about MCP can have such an address too
    else if (declared || said.spoke) hold(url, said.problem)
  }
  if (problems.length)
    return {
      state: 'fail',
      evidence: problems.map(({ said }) => said).join('; '),
      ...pagesFound(problems),
    }
  return met.length ? { state: 'pass', evidence: met.join('; ') } : none
}
