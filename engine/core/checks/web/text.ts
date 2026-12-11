import { decode, select } from './html.ts'

/** An inline `visibility: hidden` declaration, first or after another one: not `content-visibility: hidden`, whose name ends the same. */
const VISIBILITY_HIDDEN =
  '[style^="visibility:hidden" i], [style^="visibility: hidden" i], [style*=";visibility:hidden" i], [style*=";visibility: hidden" i], [style*="; visibility:hidden" i], [style*="; visibility: hidden" i]'

/**
 * Elements whose content a visitor never reads as the page's text, and elements hidden from everyone as served. A closed
 * accordion panel is text: `hidden="until-found"`, and a panel collapsed by `content-visibility: hidden` (how browsers
 * render `until-found`, and what a server-rendered panel uses in its place): find in page and search engines reach it,
 * and a click shows it.
 */
const UNSEEN = `script, style, noscript, template, svg, head, [hidden]:not([hidden="until-found" i]), [aria-hidden="true" i], [style*="display:none" i], [style*="display: none" i], ${VISIBILITY_HIDDEN}`

/** The text a visitor reads on a served page: no scripts, styles, head or hidden elements; entities decoded, spaces collapsed. */
export async function visibleText(html: string) {
  const parts: string[] = []
  let hidden = 0
  const rewriter = new HTMLRewriter()
    .on(UNSEEN, {
      element(element) {
        hidden++
        // a void or self-closing element has no end tag to wait for
        if (element.selfClosing || !element.canHaveContent) hidden--
        else element.onEndTag(() => void hidden--)
      },
    })
    .on('br, p, div, li, h1, h2, h3, h4, h5, h6, td, th, tr, section, article, footer, header, nav, address', {
      element() {
        if (!hidden) parts.push(' ')
      },
    })
    .onDocument({
      text(chunk) {
        if (!hidden) parts.push(chunk.text)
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
