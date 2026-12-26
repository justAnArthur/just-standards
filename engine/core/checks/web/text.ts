import { unseenDepth } from './hidden.ts'
import { decode, select } from './html.ts'

/**
 * Elements whose content a visitor never reads as the page's text, and elements hidden from everyone as served (an inline
 * style that hides is judged by `unseenDepth`). A closed accordion panel is text: `hidden="until-found"`, and a panel
 * collapsed by `content-visibility: hidden` (how browsers render `until-found`, and what a server-rendered panel uses in
 * its place): find in page and search engines reach it, and a click shows it.
 */
const UNSEEN = 'script, style, noscript, template, svg, head, [hidden]:not([hidden="until-found" i]), [aria-hidden="true" i]'

/**
 * Elements a browser lays out as their own block or line (HTML's flow content that isn't phrasing, plus table cells and
 * line breaks): the text either side of one, at its start or its end tag, is two words, never one.
 */
const BLOCK =
  'address, article, aside, blockquote, br, caption, dd, details, dialog, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hgroup, hr, legend, li, main, nav, ol, option, p, pre, section, summary, table, td, th, tr, ul'

/** The text a visitor reads on a served page: no scripts, styles, head or hidden elements; entities decoded, spaces collapsed. */
export async function visibleText(html: string) {
  const parts: string[] = []
  const rewriter = new HTMLRewriter()
  const hidden = unseenDepth(rewriter, UNSEEN)
  rewriter
    .on(BLOCK, {
      element(element) {
        if (!hidden.value) parts.push(' ')
        // through unseenDepth: an element keeps only its last end-tag handler
        hidden.onEnd(element, () => {
          if (!hidden.value) parts.push(' ')
        })
      },
    })
    .onDocument({
      text(chunk) {
        if (!hidden.value) parts.push(chunk.text)
      },
    })
  await rewriter.transform(new Response(html)).text()
  return decode(parts.join(''))
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
}

/** Text for comparing: lower case, without accents, punctuation as spaces, spaces collapsed. */
export const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+@]+/gu, ' ')
    .trim()

/** Whether `value` is written on the page: phone numbers by their digits, the rest as normalized text. */
export function shownOn(value: string, text: string) {
  const wanted = normalize(value)
  if (!wanted) return false
  const digits = value.replace(/\D/g, '')
  // a phone number is spelled many ways: +421 2 1234 5678, 02/1234 5678
  if (digits.length >= 7 && /^[\d\s+()./-]+$/.test(value.trim())) return text.replace(/\D/g, '').includes(digits.slice(-9))
  return normalize(text).includes(wanted)
}

export type JsonLdNode = Record<string, unknown> & { '@type'?: string | string[] }

/** Nodes that are only another node's property (an Article's publisher), as opposed to a block's or `@graph`'s own. */
export const NESTED = Symbol('nested')

const typesOf = (node: JsonLdNode) => (Array.isArray(node['@type']) ? node['@type'] : node['@type'] ? [node['@type']] : []).map(String)

function flatten(value: unknown, into: JsonLdNode[], nested = false) {
  if (Array.isArray(value)) {
    for (const entry of value) flatten(entry, into, nested)
    return
  }
  if (!value || typeof value !== 'object') return
  const node = value as JsonLdNode
  if (node['@type']) into.push(nested ? Object.assign(node, { [NESTED]: true }) : node)
  if (Array.isArray(node['@graph'])) flatten(node['@graph'], into, nested)
  // nested nodes: an Organization's address, a BreadcrumbList's items, a FAQ's answers
  for (const [key, child] of Object.entries(node)) if (key !== '@graph' && child && typeof child === 'object') flatten(child, into, true)
}

/** Every JSON-LD node with a `@type` on the page, `@graph` and nested ones included; blocks that don't parse are listed apart. */
export async function jsonLdNodes(html: string) {
  const nodes: JsonLdNode[] = []
  const invalid: number[] = []
  const blocks = await select(html, 'script[type="application/ld+json" i]')
  blocks.forEach((block, index) => {
    try {
      flatten(JSON.parse(block.text), nodes)
    } catch {
      invalid.push(index + 1)
    }
  })
  return { nodes, invalid, blocks: blocks.length }
}

/**
 * The page's own JSON-LD nodes: each block's top-level nodes, the members of their `@graph`, and their `mainEntity`
 * (what a page is about), never a node nested as another's property (an author inside an Article, an Organization's
 * address). Untyped nodes are kept: a caller filters by type. Blocks that don't parse declare nothing.
 */
export async function ownJsonLdNodes(html: string): Promise<JsonLdNode[]> {
  const nodes: JsonLdNode[] = []
  const add = (value: unknown) => {
    for (const node of Array.isArray(value) ? value : [value]) {
      if (!node || typeof node !== 'object') continue
      const record = node as JsonLdNode
      nodes.push(record)
      if (record['@graph']) add(record['@graph'])
      if (record.mainEntity) add(record.mainEntity)
    }
  }
  for (const block of await select(html, 'script[type="application/ld+json" i]')) {
    try {
      add(JSON.parse(block.text))
    } catch {
      // a block that doesn't parse declares nothing
    }
  }
  return nodes
}

/** Whether `jsonLdNodes` found this node nested as another node's property (an address, an author), not the page's own. */
export const isNested = (node: JsonLdNode) => NESTED in node

/** Nodes of one of `types`, by their short name (`Organization`, not `https://schema.org/Organization`). */
export const nodesOfType = (nodes: JsonLdNode[], types: string[]) =>
  nodes.filter(node => typesOf(node).some(type => types.includes(type.replace(/^.*[/#]/, ''))))

/** A property's value as text: strings as they are, a nested node by its `name` or `@id`, numbers as written. */
export function propertyText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(propertyText).filter(Boolean).join(', ') || undefined
  if (typeof value === 'object') {
    const node = value as Record<string, unknown>
    const parts = ['streetAddress', 'addressLocality', 'postalCode'].map(key => propertyText(node[key])).filter((part): part is string => !!part)
    if (parts.length) return parts.join(', ')
    return propertyText(node.name) ?? propertyText(node.text) ?? propertyText(node['@id']) ?? propertyText(node.url)
  }
}

export const digits = (text: string) => text.replace(/\D/g, '')

/** The digits that identify a number wherever it's written: without `+`, `00`, the trunk `0`. */
const core = (phone: string) => digits(phone).replace(/^00/, '').replace(/^0/, '')

/** Two numbers are one: the same digits, give or take the country code (`+421 2 2086 2620` and `02/2086 2620`). */
export function samePhone(a: string, b: string) {
  const [x, y] = [core(a), core(b)]
  if (x.length < 6 || y.length < 6) return false
  const [long, short] = x.length >= y.length ? [x, y] : [y, x]
  return long === short || (long.endsWith(short) && long.length - short.length <= 3)
}

// one separator at most between digits, and a `(0)` after the country code: "+421 900 200 200 (0,60 €/min)" ends at 200
const INTERNATIONAL = /(?<![\w+])\+[1-9]\d{0,3}(?:\s?\(0\))?(?:[ \u00a0./-]?\d){5,13}(?!\d)/g
const LABELED =
  /(?:\btel\b\.?|telef[oó]n\w*|phone|mobil\w*|\bmob\b\.?|\bgsm\b|call us|volajte|zavolajte|infolinka|hotline|s[ií]mi|telefon)\s*[:.]?\s*((?:\+|00)?\d(?:[ \u00a0./-]?\d){6,14})(?!\d)/gi

/** The phone numbers written in a text: international ones (`+421 …`) anywhere, national ones after a label (`Tel.: 02/…`). */
export function phonesIn(text: string) {
  const found: string[] = []
  const add = (number: string, at: number) => {
    const count = digits(number).length
    if (count < 7 || count > 15) return
    if (/fax\W*$/i.test(text.slice(Math.max(0, at - 12), at))) return
    if (!found.some(other => samePhone(other, number))) found.push(number.trim())
  }
  for (const match of text.matchAll(INTERNATIONAL)) add(match[0], match.index)
  for (const match of text.matchAll(LABELED)) add(match[1] as string, match.index)
  return found
}

export const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
