import { expect, test } from 'bun:test'
import axe from 'axe-core'

// The WCAG 2.2 A and AA tags the engine runs axe with (engine/core/checks/web/browser.ts, AXE_TAGS).
const RUN = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** Rules another item answers for with a check of its own, stricter than axe's. */
const ELSEWHERE: Record<string, string> = {
  'html-has-lang': 'accessibility/html-lang',
  'html-lang-valid': 'accessibility/html-lang',
  'html-xml-lang-mismatch': 'accessibility/html-lang',
  'meta-viewport': 'accessibility/viewport',
  'document-title': 'seo/titles',
}
/** Rules that can't fail: axe only ever leaves them for a person to review. Their criterion is in an item's manual list. */
const REVIEW_ONLY = new Set(['video-caption', 'audio-caption'])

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
const run = axe.getRules(RUN).filter(rule => !rule.tags.includes('experimental'))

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
