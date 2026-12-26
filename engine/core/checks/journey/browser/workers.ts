// No worker of a page runs: what a worker of a worker loads, and a socket that any of them opens, pass no route. The browser
// itself starts none under a page's policy, which a page takes from a `meta` element of its head and keeps without it.
import type { BrowserContext, Frame } from 'playwright-core'

const BINDING = 'journeyRefusedWorker'
const POLICY = "worker-src 'none'"

// what the in-page code touches: the project's lib has no DOM
interface PageDocument {
  contentType: string
  head: { append(element: object): void } | null
  createElement(name: 'meta'): { httpEquiv: string; content: string; remove(): void }
}
interface Violation {
  originalPolicy: string
  blockedURI: string
}
interface PageWindow {
  document: PageDocument
  addEventListener(type: 'securitypolicyviolation', listener: (event: Violation) => void, capture: true): void
  MutationObserver: new (changed: () => void) => { observe(node: object, options: object): void; disconnect(): void }
}

function fenceWorkers({ binding, policy }: { binding: string; policy: string }) {
  const window = globalThis as unknown as PageWindow & Record<string, (url: string) => void>
  // taken before any script of the page can replace it
  const report = window[binding]!
  window.addEventListener(
    'securitypolicyviolation',
    event => {
      if (event.originalPolicy === policy) report(event.blockedURI)
    },
    true,
  )
  const { document } = window
  // a drawing has no head to take a policy from
  if (!/html/.test(document.contentType)) {
    for (const name of ['Worker', 'SharedWorker']) Object.defineProperty(window, name, { value: undefined })
    return
  }
  const kept = () => {
    if (!document.head) return false
    const meta = document.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    meta.content = policy
    document.head.append(meta)
    meta.remove()
    return true
  }
  if (kept()) return
  // heard once the head is there, and before the first script in it runs
  const observer = new window.MutationObserver(() => {
    if (kept()) observer.disconnect()
  })
  observer.observe(document, { childList: true, subtree: true })
}

/** Keeps the pages of `context` from starting a worker, to be called before its first page. `url` is `blob` for one a page made itself. */
export async function stopWorkers(context: BrowserContext, refused: (frame: Frame, url: string) => void) {
  // a page can call this itself, which only makes a run say less of it
  await context.exposeBinding(BINDING, ({ frame }, url: unknown) => refused(frame, String(url)))
  await context.addInitScript(fenceWorkers, { binding: BINDING, policy: POLICY })
}
