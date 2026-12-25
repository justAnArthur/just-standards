// What checks of a website share: its home page, the links and images of a page, and short evidence.
import { type Context, crawl, decode, get, hostOf, type Page, reasonOf, refused, unreadCrawlHome, whyUnanswered } from '../../core/checks/index.ts'
import type { Outcome } from '../../core/workspace/index.ts'
import { challenged, refusal } from './firewall.ts'

/**
 * The asset's home page, answering 200; else the error to return: no url, no answer, the host's firewall, or another
 * status. The body is left unread, for the check to read as text or bytes. `init` goes to `get`: `cache: 'no-store'` for a
 * check that compares it with other answers.
 */
export async function homePage({ asset }: Pick<Context, 'asset'>, init: RequestInit = {}): Promise<Response | Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  let response: Response
  try {
    response = await get(asset.url, init)
  } catch (error) {
    return { state: 'error', ...reasonOf(whyUnanswered(error)), evidence: `${asset.url} did not respond (${(error as Error).message})` }
  }
  const turnedAway = refusal(response, true)
  if (response.status === 200 && !turnedAway) return response
  await response.body?.cancel()
  return {
    state: 'error',
    reason: turnedAway ? 'refused' : 'unavailable',
    evidence: challenged(response) ?? `${asset.url} answered ${response.status}`,
  }
}

/** The error for a check that found no page to read at the asset's home: `homePage`'s, with why where the answer says. */
export async function unreadHome(ctx: Pick<Context, 'asset'>): Promise<Outcome> {
  const home = await homePage(ctx)
  if (!(home instanceof Response)) return home
  await home.body?.cancel()
  return { state: 'error', evidence: `${ctx.asset.url} did not serve its home page` }
}

/**
 * The crawl of the asset's site for a check that reads its home page and the others: the home page, and the pages `read`
 * (200 with HTML; a challenge is no page of the site, whatever its status). Else the error to return: no url, no answer,
 * a refusal or another error of the home page.
 */
export async function crawledSite({ asset }: Pick<Context, 'asset'>): Promise<{ pages: Page[]; home: Page; read: Page[] } | Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url)
  const unread = unreadCrawlHome(asset.url, pages[0])
  if (unread) return unread
  const home = pages[0] as Page
  // the site's other pages may be read, but these checks are of what the home page shows
  if (home.status >= 400) return { state: 'error', reason: 'unavailable', evidence: `${home.url} answered ${home.status}` }
  return { pages, home, read: pages.filter(page => page.status === 200 && page.html && !refused(page.status, page.headers)) }
}

/**
 * A home page of the site at `base`: on its host (with or without `www.`), its base path, or a language's root under it
 * (`/en`, `/de-at/`, `/zh-hant`). `url` is absolute.
 */
export function isHome(url: string, base: string) {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return false
  }
  if (!/^https?:$/.test(target.protocol) || hostOf(target.href) !== hostOf(base)) return false
  const root = new URL(base).pathname.replace(/\/?$/, '/')
  const path = target.pathname.replace(/\/?$/, '/')
  // a site under a subpath (`/modo/`) has its own root: the host's root is another site (a GitHub Pages user page)
  return path.startsWith(root) && /^([a-z]{2}([-_][a-z]{2,4})?\/)?$/i.test(path.slice(root.length))
}

export interface Anchor {
  /** the `href` as written, entities decoded and trimmed: relative, `#…`, `tel:`, `mailto:` as they are */
  href: string
  /** its aria-label, title, text and images' alt, decoded and with whitespace collapsed */
  text: string
  /** inside the footer: a `<footer>`, `role="contentinfo"`, or an element whose id or class names it */
  inFooter: boolean
}

const FOOTER = 'footer, [role="contentinfo"], [id*="footer" i], [class*="footer" i]'

/** Every `<a href>` of a page, in document order. `linksOf` gives the http(s) ones resolved. */
export async function anchorsOf(html: string): Promise<Anchor[]> {
  const anchors: Anchor[] = []
  let footer = 0
  let open: Anchor | undefined
  await new HTMLRewriter()
    .on(FOOTER, {
      element(element) {
        if (element.selfClosing || !element.canHaveContent) return
        footer++
        element.onEndTag(() => void footer--)
      },
    })
    .on('a[href]', {
      element(element) {
        // a space after the label, so it doesn't run into the text
        const text = [element.getAttribute('aria-label'), element.getAttribute('title'), ''].filter(text => text !== null).join(' ')
        open = { href: decode(element.getAttribute('href') ?? '').trim(), text, inFooter: footer > 0 }
        anchors.push(open)
        // an element has one end-tag handler: a link that is itself a footer element (`class="footer-link"`) closes both
        const isFooter =
          /footer/i.test(`${element.getAttribute('id') ?? ''} ${element.getAttribute('class') ?? ''}`) || element.getAttribute('role') === 'contentinfo'
        if (element.canHaveContent)
          element.onEndTag(() => {
            open = undefined
            if (isFooter) footer--
          })
      },
      text(chunk) {
        if (open) open.text += chunk.text
      },
    })
    .on('a[href] img[alt]', {
      element(element) {
        if (open) open.text += ` ${element.getAttribute('alt')}`
      },
    })
    .transform(new Response(html))
    .text()
  for (const anchor of anchors) anchor.text = decode(anchor.text).replace(/\s+/g, ' ').trim()
  return anchors
}

export interface Image {
  tag: 'img' | 'source'
  /** what `src` says, else `data-src` (lazy loaders), else the first `srcset` candidate; empty when none does */
  written: string
  /** that, resolved and without its fragment; undefined for an inline (`data:`, `blob:`) or non-http source; as written when it is no URL */
  src?: string
  /** the attributes, entities decoded */
  attrs: Record<string, string>
  /** the link it sits in */
  link?: ImageLink
}

export interface ImageLink {
  /** the link's own text */
  text: string
  /** named besides its images: an aria-label, aria-labelledby or title, or an icon or labelled element inside */
  named: boolean
  images: Image[]
}

/**
 * Every URL a `srcset` names, as the HTML standard parses it ("parse a srcset attribute"): a URL is a run of non-space
 * characters, so a comma inside it stays (Cloudinary's `w_100,h_100`), a comma at its end ends the candidate, and
 * candidates may follow each other without a space (`a.jpg 150w,b.jpg 300w`). Descriptors are skipped.
 */
export function srcsetUrls(srcset: string) {
  const urls: string[] = []
  let at = 0
  while (at < srcset.length) {
    while (at < srcset.length && /[\s,]/.test(srcset[at] as string)) at++
    const start = at
    while (at < srcset.length && !/\s/.test(srcset[at] as string)) at++
    let url = srcset.slice(start, at)
    if (url.endsWith(',')) url = url.replace(/,+$/, '')
    else {
      // the descriptors run to the next comma outside parentheses; as in the standard's tokenizer, the first `)` ends
      // a parenthesis (they don't nest)
      let inParens = false
      while (at < srcset.length && (inParens || srcset[at] !== ',')) {
        if (srcset[at] === '(') inParens = true
        else if (srcset[at] === ')') inParens = false
        at++
      }
    }
    if (url) urls.push(url)
  }
  return urls
}

/** The first URL of a srcset, parsed as the standard does: one width stands for the rest, which come from the same source. */
const firstOfSrcset = (srcset = '') => srcsetUrls(srcset)[0] ?? ''

function urlOf(written: string, base: string) {
  if (!written || /^(data|blob|about|javascript):/i.test(written)) return undefined
  try {
    const url = new URL(written, base)
    url.hash = ''
    return /^https?:$/.test(url.protocol) ? url.href : undefined
  } catch {
    return written
  }
}

/** The images of a page in document order: each `<img>` and each `<picture>` `<source>`, with the link it sits in. */
export async function imagesOf(html: string, base: string): Promise<Image[]> {
  const images: Image[] = []
  const open: ImageLink[] = []
  const add = (tag: Image['tag'], attrs: Record<string, string>, written: string) => {
    const link = tag === 'img' ? open.at(-1) : undefined
    const image: Image = { tag, written, src: urlOf(written, base), attrs, ...(link ? { link } : {}) }
    images.push(image)
    link?.images.push(image)
  }
  const attrsOf = (element: HTMLRewriterTypes.Element) => Object.fromEntries([...element.attributes].map(([name, value]) => [name, decode(value)]))
  await new HTMLRewriter()
    .on('a', {
      element(element) {
        const named = Boolean(element.getAttribute('aria-label')?.trim() || element.getAttribute('aria-labelledby') || element.getAttribute('title')?.trim())
        open.push({ text: '', named, images: [] })
        if (element.canHaveContent) element.onEndTag(() => void open.pop())
      },
      text(chunk) {
        const link = open.at(-1)
        if (link) link.text += chunk.text
      },
    })
    // an icon or a labelled element inside the link names it
    .on('a svg, a [aria-label], a [title]', {
      element() {
        const link = open.at(-1)
        if (link) link.named = true
      },
    })
    .on('img', {
      element(element) {
        const attrs = attrsOf(element)
        add('img', attrs, (attrs.src || attrs['data-src'] || firstOfSrcset(attrs.srcset)).trim())
      },
    })
    .on('picture source', {
      element(element) {
        const attrs = attrsOf(element)
        add('source', attrs, (firstOfSrcset(attrs.srcset) || attrs.src || '').trim())
      },
    })
    .transform(new Response(html))
    .text()
  return images
}

/** `fn` over every item, at most `limit` at a time, results in order. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await fn(items[i] as T)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** "first; second; third; and 4 more", for evidence */
export function some(list: string[], shown = 5, separator = '; ') {
  const more = list.length > shown ? `${separator}and ${list.length - shown} more` : ''
  return `${list.slice(0, shown).join(separator)}${more}`
}

/** `text` cut to `max` characters, ending in "…" when cut. */
export const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** `text` cut to its last `max` characters, starting with "…" when cut: for paths, whose end says the most. */
export const tail = (text: string, max = 60) => (text.length > max ? `…${text.slice(-(max - 1))}` : text)

/** `decodeURIComponent`, or the text as it is when its percent-encoding is malformed. */
export function decoded(text: string) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
