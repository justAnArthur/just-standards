// Fixtures the axe items' tests share: a site of five pages, the home page and four the sitemap lists, what the items
// sample.
import { html, serve } from 'just-standards/sdk/testing/browser'

/** A page axe has nothing to say about. */
export const clean = '<header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Rent a car</h1><p>Cars for every trip.</p></main>'

/** Five pages: `home` on the home page, `inner` on /fleet, `clean` on the rest. */
export function fivePages(home: string, inner = home) {
  return serve({ '/': html(home), '/fleet': html(inner), '/places': html(clean), '/contact': html(clean), '/blog': html(clean) })
}

export { manualOf } from './manual.ts'
