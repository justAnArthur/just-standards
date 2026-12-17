import { local } from '../expect.ts'

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

/** HTMLRewriter hands text and attributes over as written: `&amp;amp;` stays. Decoded, a title's length and uniqueness are right. */
export const decode = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
    }
    return NAMED[code.toLowerCase()] ?? entity
  })

export interface Element {
  attrs: Record<string, string>
  text: string
}

/** Every element matching `selector`, with its attributes and text, using Bun's HTMLRewriter. */
/** `tag` inside each selector of a list: `h1, meta[a="b,c"]` and `br` give `h1 br, meta[a="b,c"] br`. */
function within(selector: string, tag: string) {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!
    if (quote) quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '[' || char === '(') depth++
    else if (char === ']' || char === ')') depth--
    else if (char === ',' && depth === 0) {
      parts.push(selector.slice(start, i))
      start = i + 1
    }
  }
  parts.push(selector.slice(start))
  return parts.map(part => `${part.trim()} ${tag}`).join(', ')
}

export async function select(html: string, selector: string): Promise<Element[]> {
  const found: Element[] = []
  const rewriter = new HTMLRewriter().on(selector, {
    element(element) {
      const entry: Element = { attrs: Object.fromEntries([...element.attributes].map(([name, value]) => [name, decode(value)])), text: '' }
      found.push(entry)
    },
    text(chunk) {
      const last = found.at(-1)
      if (last) last.text += chunk.text
    },
  })
  // a line break inside the element is a space where it is read: `Európa<br>vlastným` is two words, as on screen
  rewriter.on(within(selector, 'br'), {
    element() {
      const last = found.at(-1)
      if (last) last.text += ' '
    },
  })
  await rewriter.transform(new Response(html)).text()
  for (const entry of found) entry.text = decode(entry.text)
  return found
}

/**
 * The URL a page's relative URLs resolve against, as browsers take it: the `href` of its first `<base>` that has one,
 * itself resolved against the page's URL; that URL when there is no such `<base>`, or it names no usable address. `url` is
 * where the page was served from, after redirects. What the page itself is stays `url`: compare with that. On a preview, a
 * base naming production is the preview's (`local`), as its other production URLs are. A `base-uri` policy that makes a
 * browser ignore the base isn't read.
 */
export function documentBase(html: string, url: string): string {
  if (!/<base\b/i.test(html)) return url
  let href: string | undefined
  let templates = 0
  new HTMLRewriter()
    // a template's content is no part of the document
    .on('template', {
      element(element) {
        if (!element.canHaveContent) return
        templates++
        element.onEndTag(() => void templates--)
      },
    })
    .on('base[href]', {
      element(element) {
        if (templates || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return
        href ??= decode(element.getAttribute('href') ?? '')
      },
    })
    .transform(html)
  const base = href === undefined ? undefined : URL.parse(href, url)
  if (!base || /^(data|javascript):$/.test(base.protocol)) return url
  // production named over http:// is the same site: the preview stands in for its https origin only
  const secure = base.href.replace(/^http:/, 'https:')
  const served = local(secure)
  return served === secure ? local(base.href) : served
}

/** Elements whose content is text, not markup: a `</div>` or `$RC(` inside a script's string is neither. */
const RAW_TEXT = 'script|style|textarea|title|template|noscript|iframe|xmp|noembed'

interface Token {
  start: number
  end: number
  /** `comment`, `div`, `/div`, or the raw-text element's name */
  kind: string
  /** a raw-text element's attributes and body */
  attributes?: string
  body?: string
}

/** The comments, `<div>` opens and closes, and raw-text elements of `html`, in one pass. */
function tokensOf(html: string): Token[] {
  const pattern = new RegExp(`<!--[\\s\\S]*?(?:-->|$)|<(${RAW_TEXT})(?=[\\s/>])([^>]*)>([\\s\\S]*?)(?:<\\/\\1\\s*>|$)|<div(?=[\\s/>])[^>]*>|<\\/div\\s*>`, 'gi')
  const found: Token[] = []
  for (const match of html.matchAll(pattern)) {
    const start = match.index
    const end = start + match[0].length
    if (match[1]) found.push({ start, end, kind: match[1].toLowerCase(), attributes: match[2] ?? '', body: match[3] ?? '' })
    else if (match[0].startsWith('<!--')) found.push({ start, end, kind: 'comment' })
    else found.push({ start, end, kind: match[0][1] === '/' ? '/div' : 'div' })
  }
  return found
}

/** A script the browser runs: no `type`, or a JavaScript one. */
const runs = (attributes: string) => {
  const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1]
  return !type || /^(text|application)\/(java|ecma)script$|^module$/i.test(type)
}

/**
 * The page as React's own inline scripts leave it, before any app code runs. A streamed page (Next's prerendered
 * routes among them) serves a Suspense boundary's fallback in place and its finished content later in the same response,
 * in `<div hidden id="S:n">`, then swaps it in with an inline `$RC("B:n","S:n")` or `$RR(...)` (a boundary) or
 * `$RS("S:n","P:n")` (a segment). Applying the swaps the response's own running scripts carry reads the content where
 * visitors see it; a boundary the response doesn't complete, or one React gives up on (`$RX`), keeps its fallback.
 */
export function streamed(html: string) {
  if (!html.includes('<div hidden id="S:')) return html
  const tokens = tokensOf(html)
  // the swaps the page's running scripts make: a boundary or placeholder id → the segment that fills it
  const fills = new Map<string, string>()
  for (const token of tokens)
    if (token.kind === 'script' && runs(token.attributes ?? ''))
      for (const [, kind, first, second] of (token.body ?? '').matchAll(/\$R([CRS])\(\s*"([BSP]:\w+)"\s*,\s*"([BSP]:\w+)"/g))
        if (kind === 'S') fills.set(second!, first!)
        else fills.set(first!, second!)
  if (!fills.size) return html
  const used = new Set(fills.values())
  // each token's match: a div's close, a boundary comment's `<!--/$-->`
  const closes = new Map<number, number>()
  const divs: number[] = []
  const boundaries: number[] = []
  for (const [i, token] of tokens.entries()) {
    if (token.kind === 'div') divs.push(i)
    else if (token.kind === '/div') {
      const open = divs.pop()
      if (open !== undefined) closes.set(open, i)
    } else if (token.kind === 'comment') {
      const text = html.slice(token.start, token.end)
      if (/^<!--\$[?!]?-->$/.test(text)) boundaries.push(i)
      else if (text === '<!--/$-->') {
        const open = boundaries.pop()
        if (open !== undefined) closes.set(open, i)
      }
    }
  }
  // each segment: the token range of its content
  const segments = new Map<string, { open: number; close: number }>()
  for (const [i, token] of tokens.entries()) {
    if (token.kind !== 'div') continue
    const id = /^<div hidden id="(S:\w+)">$/.exec(html.slice(token.start, token.end))?.[1]
    const close = closes.get(i)
    if (id && used.has(id) && close !== undefined && !segments.has(id)) segments.set(id, { open: i, close })
  }
  const placeholder = (token: Token | undefined) =>
    token?.kind === 'template' && !token.body ? /^\s+id="([BP]:\w+)"\s*$/.exec(token.attributes ?? '')?.[1] : undefined

  const out: string[] = []
  const filling = new Set<string>()
  // copies html from `from` to `to`, token `first` on, with swapped segments taken out and their content put in place
  const render = (from: number, to: number, first: number) => {
    let at = from
    for (let i = first; i < tokens.length && tokens[i]!.start < to; i++) {
      const token = tokens[i]!
      if (token.start < at) continue
      const segment = token.kind === 'div' ? [...segments.values()].find(found => found.open === i) : undefined
      if (segment) {
        out.push(html.slice(at, token.start))
        at = tokens[segment.close]!.end
        i = segment.close
        continue
      }
      const boundary = token.kind === 'comment' && html.slice(token.start, token.end) === '<!--$?-->' && tokens[i + 1]?.start === token.end
      const id = boundary ? placeholder(tokens[i + 1]) : token.kind === 'template' ? placeholder(token) : undefined
      const fill = id && fills.get(id)
      const content = fill && !filling.has(fill) ? segments.get(fill) : undefined
      const end = boundary ? closes.get(i) : i
      if (!content || end === undefined) continue
      out.push(html.slice(at, token.start))
      filling.add(fill!)
      if (boundary) out.push('<!--$-->')
      render(tokens[content.open]!.end, tokens[content.close]!.start, content.open + 1)
      if (boundary) out.push('<!--/$-->')
      filling.delete(fill!)
      at = tokens[end]!.end
      i = end
    }
    out.push(html.slice(at, to))
  }
  render(0, html.length, 0)
  return out.join('')
}
