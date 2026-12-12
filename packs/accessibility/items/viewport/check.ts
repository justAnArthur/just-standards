import { type Context, get, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'

/** A phone's browser: a site that serves phones their own HTML (dynamic serving) is read as a phone gets it. */
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36'
const DEVICE_WIDTH = /width\s*=\s*device-width/i
/** Zooming turned off, capped below 2x (WCAG asks for 200 %), or the page shown shrunk (initial-scale under 1). */
const NO_ZOOM = /user-scalable\s*=\s*(no|0)\b|maximum-scale\s*=\s*(0*1(\.\d*)?|0*\.\d+|0)\s*($|[,;])|initial-scale\s*=\s*(0*\.\d+|0)\s*($|[,;])/i

/** What is wrong with a page's viewport tags, or undefined when it fits the phone and can be zoomed. */
function problemOf(contents: string[]) {
  if (contents.length === 0) return 'no viewport meta'
  const wrong = contents.find(content => !DEVICE_WIDTH.test(content) || NO_ZOOM.test(content))
  if (!wrong) return undefined
  return DEVICE_WIDTH.test(wrong) ? `"${wrong}" turns zoom off or caps it` : `"${wrong}" has no width=device-width`
}

/**
 * On every crawled page, read as a phone gets it: a viewport meta with `width=device-width`, and none that turns zoom off,
 * caps it under 2x or shrinks the page. A page that doesn't answer 200 isn't this item's to judge (a broken sitemap entry
 * is a link check's); a site that turns the phone away can't be measured.
 */
export default async function viewport(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: string[] = []
  const unread: string[] = []
  let read = 0
  for (const page of pages) {
    const path = pathOf(page.url)
    if (page.status !== 200) {
      unread.push(`${path} (${page.status})`)
      continue
    }
    const response = await get(page.final, { headers: { 'user-agent': PHONE } })
    if (response.status !== 200) {
      await response.body?.cancel()
      unread.push(`${path} (${response.status} to a phone)`)
      continue
    }
    read++
    const tags = (await select(await response.text(), 'meta[name]')).filter(tag => tag.attrs.name?.trim().toLowerCase() === 'viewport')
    const problem = problemOf(tags.map(tag => tag.attrs.content ?? ''))
    if (problem) problems.push(`${path}: ${problem}`)
  }

  const skipped = unread.length ? `; not read: ${some(unread, 3)}` : ''
  if (read === 0) return { state: 'error', evidence: `no page answered a phone with HTML${skipped}` }
  const sample = `${read} pages read as a phone${skipped}`
  if (problems.length) return { state: 'fail', evidence: `${some(problems, 5)} (${sample})` }
  return { state: 'pass', evidence: `every page has width=device-width and lets the visitor zoom (${sample})` }
}
