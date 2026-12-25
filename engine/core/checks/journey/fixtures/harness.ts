// A loopback site and a session on it, for the tests of the browser side. Test-only.
import { loopback } from 'just-standards/sdk/testing/loopback'
import { browsing, closeBrowser } from '../../index.ts'
import { act, openSession, type Session, settle, snapshot, type Snapshot } from '../browser/page.ts'
import { fixture } from './server.ts'

type Route = string | ((request: Request) => Response | Promise<Response>)

export const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })

/** `routes` by path, over the planted sites of this folder. `served` holds every request that got to the server. */
export function testSite(routes: Record<string, Route> = {}) {
  const served: string[] = []
  const server = loopback({
    fetch(request) {
      const { pathname, search } = new URL(request.url)
      served.push(`${request.method} ${pathname}${search}`)
      const route = routes[pathname]
      if (route === undefined) return fixture(pathname)
      return typeof route === 'string' ? html(route) : route(request)
    },
  })
  const base = `http://localhost:${server.port}`

  /** A session on `path`, loaded and settled. */
  const visit = <T>(path: string, fn: (session: Session) => Promise<T>, { robots = '', goal = 'Find the price', scale = 1 } = {}) =>
    browsing(
      async context => {
        const url = new URL(path, base)
        const session = await openSession(context, url, goal, robots)
        // a page the gate stops is an answer too
        await session.page.goto(url.href).catch(() => {})
        await settle(session.page)
        return fn(session)
      },
      { serviceWorkers: 'block', acceptDownloads: false, deviceScaleFactor: scale },
    )

  const stop = async () => {
    await closeBrowser()
    await server.stop(true)
  }
  return { server, base, served, visit, stop }
}

/** The ref of the element the snapshot offers with `role` and `name`. */
export function refOf(seen: Snapshot, role: string, name: string) {
  const found = [...seen.refs.values()].find(element => element.role === role && element.name === name)
  if (!found) throw new Error(`no ${role} "${name}" in ${seen.text}`)
  return found.ref
}

export async function click(session: Session, name: string, role = 'link') {
  const seen = await snapshot(session.page)
  const acted = await act(session, seen, { tool: 'click', ref: refOf(seen, role, name) })
  if (!acted.refusal) await settle(session.page)
  return acted
}

export async function open(session: Session, link: string) {
  const acted = await act(session, await snapshot(session.page), { tool: 'open', link })
  if (!acted.refusal) await settle(session.page)
  return acted
}
