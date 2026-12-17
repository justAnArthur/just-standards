import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { anchorsOf, some } from 'just-standards/sdk/site'
import { htmlPages, quote, textNodes } from '../../shared.ts'
import { defaultTagline, samplePost, sampleText } from './wordpress.ts'

interface Rule {
  what: string
  /** tested on each visible text node */
  test: (node: string) => RegExpMatchArray | null | undefined
}

/** Leftovers in visible text. Case matters for the code values: "Null" in prose is a word, `null` rendered is a bug. */
export const RULES: Rule[] = [
  {
    what: 'filler text',
    test: node =>
      node.match(
        /\blorem ipsum\b|\bdolor sit amet\b|\blipsum\b|\bli europan lingues\b|\bfar far away,? behind the word mountains\b|\bthe quick brown fox jumps\b/i,
      ),
  },
  {
    what: "a template's sample copy",
    test: node =>
      node.match(
        /\b(your|insert|add|enter|type|put|write) (own )?(text|title|heading|headline|content|description|copy|caption|name|company name|tagline|subtitle|paragraph) here\b|\b(heading|title|text|headline|subtitle|caption|content) (goes )?here\b|\b(sample|example|dummy|placeholder) (text|title|heading|headline|content|copy|paragraph|page|post|product|description)\b|\bclick (here )?to edit\b|\bjohn doe\b|\bjane doe\b|\b123 main st(reet)?\b|\(555\) ?555|\b(example|email|name|your|you)@(example|domain|yourdomain|email|company)\.(com|org|net)\b|\byour company name\b|\btext sem\b|\bihr text hier\b/i,
      ) ??
      node.match(/^(sample|example|placeholder|dummy|heading|subheading|button( text)?|link text|title|subtitle|tagline|text|caption|hello world!?)$/i) ??
      // a Slovak or Czech template's "your text": the whole text, alone or with its instruction ("Napíšte sem váš text", "Váš text…")
      node.match(
        /^((sem|tu|zde) )?((nap[ií][sš]te|vlo[zž]te|zadajte|zadejte|dopl[nň]te|upravte) )?((sem|tu|zde) )?(bude |pr[ií]de |p[rř]ijde )?(v[aá]š|vas|svoj|sv[uů]j) text( (sem|tu|zde))?[.…!]*$/i,
      ),
  },
  { what: 'a to-do', test: node => node.match(/\b(TODO|FIXME|TBD|XXX)\b(?=\s*[:\-–(]|$)/) },
  {
    what: 'an unfilled template',
    test: node => node.match(/\{\{[^{}]{0,60}\}\}|\$\{[^{}]{1,60}\}|\{(?:[a-z][\w.]*|[A-Z_]{3,})\}|%(?:s|d)\b|\[\[[^\]]{1,40}\]\]/),
  },
  {
    what: 'a value rendered as text',
    test: node =>
      node.match(
        /^(undefined|null|NaN|\[object Object\])$|\bundefined\b|\bNaN\b|\[object Object\]|(?:€|\$|£|EUR|Kč|DKK|kr\.?)\s?null\b|\bnull\s?(?:€|EUR|Kč|DKK|kr)/,
      ),
  },
  {
    what: 'an unfinished section',
    test: node =>
      node.length <= 80
        ? node.match(
            /\bcoming soon\b|\bunder construction\b|\bvo výstavbe\b|\bpripravujeme\b|\bčoskoro (tu|k dispozícii)\b|\bkemur (skjótt|bráðum)\b|\bkommer snart\b|\bin bearbeitung\b|\bdemnächst\b/i,
          )
        : null,
  },
]

/** URL attributes a broken expression leaves its mark in: `href="/cars/undefined"`. */
const BROKEN_URL = /(^|[/=?&])(undefined|null|NaN)([/?&#]|$)/

/** An image service or file name that stands in for a real picture. */
const PLACEHOLDER_IMAGE =
  /placehold\.(co|it)|placeholder\.com|dummyimage\.com|picsum\.photos|placekitten\.com|loremflickr\.com|fakeimg\.pl|placebear\.com|[/_.-](placeholder|no[-_]?image|default[-_]image|image[-_]coming[-_]soon|dummy)[^/]*\.(png|jpe?g|gif|webp|avif|svg)\b/i

/** Text a visitor or a search result reads outside the body's text: image alternatives and the page's description. */
const ATTRIBUTE_TEXT = 'body img[alt], body img[title], meta[name="description"], meta[property="og:title"], meta[property="og:description"]'

/** The first rule a text breaks, with what it says around the match. */
function broken(text: string) {
  for (const rule of RULES.filter(rule => rule.what !== 'an unfinished section')) {
    const match = rule.test(text)
    if (match) return `${rule.what} ${quote(text.length <= 60 ? text : text.slice(Math.max(0, (match.index ?? 0) - 20), (match.index ?? 0) + 40))}`
  }
}

/** What WordPress filled the site with when it was installed, still there: its tagline, its first post, its sample page. */
async function sampleSite(html: string, nodes: string[]): Promise<string[]> {
  const found: string[] = []
  // the <title> is read here only: a page's own title may name any of the other rules' words
  const said = [...nodes, ...(await select(html, 'head > title')).map(title => title.text)]
  for (const meta of await select(html, 'meta[name="description"], meta[property="og:title"], meta[property="og:description"]'))
    said.push(meta.attrs.content ?? '')
  for (const text of said) {
    const tagline = defaultTagline(text.replace(/\s+/g, ' ').trim())
    if (tagline) found.push(`WordPress's default tagline ${quote(tagline)}`)
  }
  for (const node of nodes) if (sampleText(node)) found.push(`WordPress's sample text ${quote(node)}`)
  // on a site that isn't WordPress, a post of that name is someone's own
  if (/\/wp-(content|includes|json)\b/.test(html))
    for (const link of await anchorsOf(html)) if (samplePost(link)) found.push(`WordPress's sample post ${quote(link.text)}`)
  return found
}

/** Every leftover on one page, as "what "quote"". */
export async function leftovers(html: string): Promise<string[]> {
  const found: string[] = []
  const nodes = await textNodes(html)
  if (nodes.length === 0) found.push('an empty page: no visible text as served')
  for (const node of nodes) {
    for (const rule of RULES) {
      const match = rule.test(node)
      if (!match) continue
      const at = match.index ?? 0
      const around = node.length <= 60 ? node : node.slice(Math.max(0, at - 20), at + 40)
      found.push(`${rule.what} ${quote(around)}`)
    }
  }
  for (const element of await select(html, ATTRIBUTE_TEXT)) {
    const text = (element.attrs.content ?? element.attrs.alt ?? element.attrs.title ?? '').replace(/\s+/g, ' ').trim()
    const problem = text && broken(text)
    if (problem) found.push(`${problem} in ${element.attrs.content !== undefined ? 'the page description' : 'an image text'}`)
  }
  for (const element of await select(html, 'body img, body picture source')) {
    const src = [element.attrs.src, element.attrs['data-src'], element.attrs.srcset].filter(Boolean).join(' ')
    const match = src.match(PLACEHOLDER_IMAGE)
    if (match) found.push(`a placeholder image ${quote(match[0].replace(/^[/_.-]/, ''))}`)
  }
  for (const element of await select(html, 'body a[href], body img[src]')) {
    const url = element.attrs.href ?? element.attrs.src ?? ''
    if (BROKEN_URL.test(url) && !/^(mailto|tel):/i.test(url)) found.push(`a URL built from a missing value ${quote(url)}`)
  }
  return [...new Set([...found, ...(await sampleSite(html, nodes))])]
}

/** No sampled page shows filler, a CMS's sample content, to-dos, unfilled templates, code values as text, or "coming soon" sections. */
export default async function noPlaceholder(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures: string[] = []
  for (const page of pages) for (const leftover of await leftovers(page.html)) failures.push(`${pathOf(page.url)}: ${leftover}`)
  if (failures.length === 0) return { state: 'pass', evidence: `no placeholders on ${pages.length} pages (the home page and a sample of the sitemap)` }
  return { state: 'fail', evidence: `${some(failures)} (${pages.length} pages checked)` }
}
