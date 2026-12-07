import type { Page } from 'playwright-core'
import { type Context, type Focus, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { closeBanner } from 'just-standards/sdk/probe'
import type { DomDocument, DomElement } from 'just-standards/sdk/dom'

declare const document: DomDocument, window: { scrollTo(x: number, y: number): void }

/** What skip links say, in the site languages: "skip to content", "preskočiť na obsah", "zum Inhalt", "beint til innihald"… */
const SKIP =
  /skip|jump to|main content|to content|preskoč|prejsť na|na obsah|hlavn\S* obsah|přeskoč|zum inhalt|inhalt springen|zum hauptinhalt|beint til|til innihald|hop til|aller au contenu|ir al contenido|vai al contenuto|przejdź do|ugrás/i

/** Where skip links point when their text is an icon or another language. */
const TO_CONTENT = /^#(main|content|main-?content|obsah|inhalt|innihald|page|primary)/i

const isSkip = (stop: Pick<Focus, 'tag' | 'text' | 'href'>) =>
  stop.tag === 'a' && !!stop.href?.startsWith('#') && (SKIP.test(stop.text) || TO_CONTENT.test(stop.href))

interface Activated {
  href: string
  /** after Enter on the skip link, focus (or the next Tab) is inside its target */
  moved: boolean
  /** the target holds no text: an empty anchor at the top, not the content */
  empty: boolean
}

interface Probe {
  activated?: Activated
}

/** In the page: Tab starts from the top. */
function fromTheTop() {
  document.activeElement?.blur?.()
  const start = document.createElement('span')
  start.tabIndex = -1
  start.id = '__std-skip'
  document.body.prepend(start)
  start.focus()
  window.scrollTo(0, 0)
}

/** In the page: the focused element, as a Tab stop. */
function focused() {
  const el = document.activeElement
  return el && el !== document.body
    ? { tag: el.tagName.toLowerCase(), text: String(el.innerText ?? '').trim(), href: el.getAttribute('href') ?? undefined }
    : undefined
}

/** In the page: whether focus is in the element the skip link points at, and whether that element holds anything. */
function landed(href: string) {
  const target: DomElement | null = document.getElementById(decodeURIComponent(href.slice(1)))
  let inside = false
  for (let el = document.activeElement; el && target; el = el.parentElement) if (el === target) inside = true
  return { inside, empty: !target || String(target.innerText ?? '').trim().length === 0 }
}

/**
 * Closes the cookie banner as a visitor would, then uses the skip link: the first two Tabs, Enter on the skip link, and
 * where focus is after it (or after one more Tab, which starts from the fragment's target in every browser).
 */
export async function probe(page: Page): Promise<Probe> {
  await closeBanner(page)
  await page.evaluate(fromTheTop)
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Tab')
    if (i === 0) await page.evaluate(() => document.getElementById('__std-skip')?.remove())
    const stop = await page.evaluate(focused)
    if (!stop || !isSkip(stop)) continue
    const href = stop.href as string
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    let after = await page.evaluate(landed, href)
    if (!after.inside) {
      await page.keyboard.press('Tab')
      after = await page.evaluate(landed, href)
    }
    return { activated: { href, moved: after.inside, empty: after.empty } }
  }
  return {}
}

/** On one page: a skip link among the first Tab stops that says it skips, shows when focused and takes focus to the content. */
function judge(visit: Visit): { problem?: string; found?: string } {
  const where = pathOf(visit.final)
  const stops = (visit.keyboard ?? []).filter(stop => !stop.none)
  const first = stops[0]
  if (!first) return { problem: `${where}: Tab focuses nothing on the page` }
  const skip = stops.slice(0, 2).find(isSkip)
  const said = `the first Tab stop is "${first.text || first.href || first.tag}" (${first.tag}${first.href ? ` → ${first.href}` : ''})`
  if (!skip) return { problem: `${where}: no skip link: ${said}` }
  if (skip.anchorTarget === false)
    return { problem: `${where}: the skip link "${skip.text}" points at ${skip.href}, which no element on the page has as its id` }
  if (!skip.shown) return { problem: `${where}: the skip link "${skip.text}" stays hidden when focused` }
  const { activated } = (visit.probe ?? {}) as Probe
  if (activated?.empty) return { problem: `${where}: the skip link "${skip.text}" points at ${skip.href}, an element with no content` }
  if (activated && !activated.moved) return { problem: `${where}: Enter on the skip link "${skip.text}" leaves focus outside ${skip.href}` }
  return { found: `"${skip.text}" → ${skip.href}` }
}

/** On the home page and the sampled pages, the first Tab offers a working skip link to the content. */
export default async function skipLink(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const judged = visits.map(judge)
  const problems = judged.flatMap(result => (result.problem ? [result.problem] : []))
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  const links = [...new Set(judged.map(result => result.found))]
  return { state: 'pass', evidence: `skip link ${links.join(', ')}, visible when focused, moves focus to the content on ${visits.length} pages` }
}
