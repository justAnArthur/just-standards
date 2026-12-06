import { decode, select } from './html.ts'

/** Elements whose content a visitor never reads as the page's text. */
const UNSEEN = /<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi
/** Elements hidden from everyone, as served: `hidden`, `aria-hidden="true"`, inline `display:none` or `visibility:hidden`. */
const HIDDEN_OPEN =
  /<([a-z][\w-]*)\b[^>]*?(\shidden(\s|=|>|\/)|aria-hidden\s*=\s*["']?true|style\s*=\s*["'][^"']*(display\s*:\s*none|visibility\s*:\s*hidden))[^>]*>/gi

/** Drops each hidden element with its content, matching nested tags of the same name. */
function dropHidden(html: string) {
  let out = html
  for (let guard = 0; guard < 500; guard++) {
    HIDDEN_OPEN.lastIndex = 0
    const match = HIDDEN_OPEN.exec(out)
    if (!match) break
    const tag = (match[1] as string).toLowerCase()
    const start = match.index
    if (match[0].endsWith('/>') || /^(img|input|br|hr|meta|link|source)$/.test(tag)) {
      out = out.slice(0, start) + out.slice(start + match[0].length)
      continue
    }
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    re.lastIndex = start + match[0].length
    let depth = 1
    let end = out.length
    for (let next = re.exec(out); next; next = re.exec(out)) {
      depth += next[1] ? -1 : 1
      if (depth === 0) {
        end = next.index + next[0].length
        break
      }
    }
    out = out.slice(0, start) + out.slice(end)
  }
  return out
}

/** The text a visitor reads on a served page: no scripts, styles, head or hidden elements; entities decoded, spaces collapsed. */
export function visibleText(html: string) {
  const body = dropHidden(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(UNSEEN, ' '))
  return decode(body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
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

const typesOf = (node: JsonLdNode) => (Array.isArray(node['@type']) ? node['@type'] : node['@type'] ? [node['@type']] : []).map(String)

function flatten(value: unknown, into: JsonLdNode[]) {
  if (Array.isArray(value)) {
    for (const entry of value) flatten(entry, into)
    return
  }
  if (!value || typeof value !== 'object') return
  const node = value as JsonLdNode
  if (node['@type']) into.push(node)
  if (Array.isArray(node['@graph'])) flatten(node['@graph'], into)
  // nested nodes: an Organization's address, a BreadcrumbList's items, a FAQ's answers
  for (const [key, child] of Object.entries(node)) if (key !== '@graph' && child && typeof child === 'object') flatten(child, into)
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
