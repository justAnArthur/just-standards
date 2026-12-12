import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'

/** Attributes that make an element act as a link without an `href` a crawler can follow. */
const SCRIPTED = ['onclick', 'routerlink', 'ng-href', 'data-href', 'data-url', 'data-link']

/**
 * The links on a page that a crawler can't follow (Google can only crawl an `<a>` with an `href` that resolves to a web
 * address): an `<a>` without `href` that a script or a framework attribute makes a link, `href` on another element, an
 * `href` that runs JavaScript (`javascript:`), or one that is no URL at all. An `<a>` with a `role` (a button, a tab)
 * isn't a link, and a bare `<a id>` or `<a name>` is a fragment target: both are left out, as Lighthouse does.
 */
export async function uncrawlable(html: string, base: string) {
  const found: string[] = []
  const shown = (tag: string, attrs: Record<string, string>) => {
    const named = ['href', ...SCRIPTED].find(name => name in attrs)
    return `<${tag}${named ? ` ${named}="${(attrs[named] ?? '').slice(0, 50)}"` : ''}>`
  }
  await new HTMLRewriter()
    .on('*', {
      element(element) {
        const tag = element.tagName.toLowerCase()
        const attrs = Object.fromEntries([...element.attributes].map(([name, value]) => [name.toLowerCase(), value]))
        if (tag === 'a') {
          if (attrs.role?.trim()) return
          if (!('href' in attrs)) {
            if (SCRIPTED.some(name => name in attrs)) found.push(`${shown(tag, attrs)} has no href: a script makes it a link`)
            return
          }
          const href = (attrs.href ?? '').replace(/\s/g, '')
          if (/^javascript:/i.test(href)) found.push(`${shown(tag, attrs)}: a javascript: href is no address to crawl`)
          else if (/^(file|about):/i.test(href)) found.push(`${shown(tag, attrs)} is no web address`)
          else if (href)
            try {
              new URL(href, base)
            } catch {
              found.push(`${shown(tag, attrs)} is no URL`)
            }
          return
        }
        // `href` belongs to <a>, <area>, <link> and <base>: on a span or div it is a link only a script follows
        if ('href' in attrs && !['area', 'link', 'base', 'use', 'image', 'feimage', 'textpath', 'mpath'].includes(tag))
          found.push(`${shown(tag, attrs)}: href on a <${tag}> is a link only a script follows`)
      },
    })
    .transform(new Response(html))
    .text()
  return found
}

/** Every crawled page's links are `<a href>` elements with a web address a crawler can follow. */
export default async function crawlableLinks(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  for (const page of pages) {
    const found = [...new Set(await uncrawlable(page.html, page.final))]
    if (found.length) problems.push(`${pathOf(page.url)}: ${some(found, 2, ', ')}`)
  }
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${pages.length} pages)` }
  return { state: 'pass', evidence: `every link is an <a href> with a web address (${pages.length} pages)` }
}
