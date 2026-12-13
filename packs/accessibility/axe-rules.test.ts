import { expect, test } from 'bun:test'
import axe from 'axe-core'
import { AXE_TAGS } from 'just-standards/sdk'

/** Rules another item answers for with a check of its own, stricter than axe's. */
const ELSEWHERE: Record<string, string> = {
  'html-has-lang': 'accessibility/html-lang',
  'html-lang-valid': 'accessibility/html-lang',
  'html-xml-lang-mismatch': 'accessibility/html-lang',
  'meta-viewport': 'accessibility/viewport',
  'document-title': 'seo/titles',
}
/**
 * Rules left to a person, their criterion in an item's manual list: those axe can't fail (it only ever leaves them for
 * review), and label-content-name-mismatch, which fails names the ACT rule it implements (2ee8b8) passes: a name that
 * holds the visible words in order with a separator between them ("Audio: Global News Podcast - Are…", bbc.co.uk).
 */
const REVIEW_ONLY = new Set(['video-caption', 'audio-caption', 'label-content-name-mismatch'])

const pack = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/pack.yml`).text()) as { items: (string | { id: string })[] }
const owners = new Map<string, string[]>()
for (const entry of pack.items) {
  const id = typeof entry === 'string' ? entry : entry.id
  const item = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/items/${id}/item.yml`).text()) as {
    check: { expect?: { axe?: { rules?: string[] } }[] }
  }
  for (const rule of item.check.expect?.flatMap(e => e.axe?.rules ?? []) ?? []) owners.set(rule, [...(owners.get(rule) ?? []), id])
}
// experimental rules don't run unless asked for by tag
const run = axe.getRules([...AXE_TAGS]).filter(rule => !rule.tags.includes('experimental'))

test('every axe rule the engine runs is answered for by exactly one item', () => {
  const unowned = run.map(rule => rule.ruleId).filter(id => !owners.has(id) && !ELSEWHERE[id] && !REVIEW_ONLY.has(id))
  const shared = [...owners].filter(([, ids]) => ids.length > 1).map(([rule, ids]) => `${rule}: ${ids.join(', ')}`)
  expect({ unowned, shared }).toEqual({ unowned: [], shared: [] })
})

test('junk: an item that names a rule axe does not have (a typo) is caught', () => {
  const known = new Set(axe.getRules().map(rule => rule.ruleId))
  expect([...owners.keys()].filter(rule => !known.has(rule))).toEqual([])
  expect(known.has('color-contrats')).toBe(false)
})
