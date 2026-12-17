import { type Context, documentBase, hostOf, type Outcome, pathOf } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'

/**
 * Link texts that say nothing of where they lead, by language: Lighthouse's lists for English and German, ours for
 * Slovak and Czech. Compared whole, in lower case, without surrounding punctuation.
 */
export const GENERIC = new Set([
  // en (Lighthouse)
  'click here',
  'click this',
  'go',
  'here',
  'information',
  'learn more',
  'more',
  'more info',
  'more information',
  'right here',
  'read more',
  'see more',
  'start',
  'this',
  // de (Lighthouse)
  'klicke hier',
  'hier klicken',
  'hier',
  'mehr',
  'weiterlesen',
  'mehr erfahren',
  'mehr infos',
  'mehr lesen',
  'weiter',
  'start',
  'information',
  'informationen',
  // sk
  'kliknite sem',
  'klikni sem',
  'sem',
  'tu',
  'tu kliknite',
  'viac',
  'viac info',
  'viac informácií',
  'čítať viac',
  'zistiť viac',
  'zistite viac',
  'pokračovať',
  'tu nájdete',
  'odkaz',
  // cs
  'klikněte sem',
  'klikni sem',
  'zde',
  'více',
  'víc',
  'více info',
  'více informací',
  'číst více',
  'zjistit více',
  'zjistěte více',
  'pokračovat',
  'odkaz',
])

interface Link {
  href: string
  text: string
  /** the fallbacks Google reads when the text is empty: the title attribute, an image's alt; and the accessible name */
  title: string
}

/** Every `<a href>` of a page with its text (an image's alt counts) and its title or aria-label. */
async function linksOf(html: string) {
  const links: Link[] = []
  let open: Link | undefined
  await new HTMLRewriter()
    .on('a[href]', {
      element(element) {
        open = {
          href: element.getAttribute('href') ?? '',
          text: '',
          title: `${element.getAttribute('title') ?? ''} ${element.getAttribute('aria-label') ?? ''}`,
        }
        links.push(open)
        if (element.canHaveContent) element.onEndTag(() => void (open = undefined))
        else open = undefined
      },
      text(chunk) {
        if (open) open.text += chunk.text
      },
    })
    .on('a[href] img[alt]', {
      element(element) {
        if (open) open.text += ` ${element.getAttribute('alt')} `
      },
    })
    .on('a[href] script, a[href] style, a[href] svg title', {
      element: element => void element.remove(),
    })
    .transform(new Response(html))
    .text()
  return links
}

const squash = (text: string) =>
  text
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const bare = (text: string) =>
  squash(text)
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/**
 * Each crawled page's links to the site's own pages say where they lead: some text (or, for an image, its alt; else a
 * title or an accessible name), and not a generic "read more" or "click here".
 */
export default async function linkText(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const host = hostOf(ctx.asset.url as string)
  const empty = new Map<string, Set<string>>()
  const generic = new Map<string, Set<string>>()
  let judged = 0
  for (const page of pages) {
    const base = documentBase(page.html, page.final)
    for (const link of await linksOf(page.html)) {
      let url: URL
      try {
        url = new URL(link.href, base)
      } catch {
        continue
      }
      const within = url.hash && (link.href.trim().startsWith('#') || url.pathname === new URL(page.final).pathname)
      if (!/^https?:$/.test(url.protocol) || hostOf(url.href) !== host || within) continue
      judged++
      const text = bare(link.text)
      const path = pathOf(page.url)
      if (!text && !bare(link.title)) empty.set(path, (empty.get(path) ?? new Set()).add(pathOf(url.href)))
      else if (text && GENERIC.has(text) && !bare(link.title).replace(text, '').trim())
        generic.set(path, (generic.get(path) ?? new Set()).add(`"${squash(link.text)}" → ${pathOf(url.href)}`))
    }
  }
  if (!judged) return { state: 'na', evidence: `no links to the site's own pages on ${pages.length} pages` }
  const problems = [
    ...[...empty].map(([path, targets]) => `${path}: links with no text to ${some([...targets], 3, ', ')}`),
    ...[...generic].map(([path, links]) => `${path}: ${some([...links], 3, ', ')}`),
  ]
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${judged} internal links on ${pages.length} pages)` }
  return { state: 'pass', evidence: `every internal link says where it leads (${judged} links on ${pages.length} pages)` }
}
