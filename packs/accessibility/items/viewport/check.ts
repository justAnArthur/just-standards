import { type Context, get, type Outcome, pathOf, select, withChecker } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { refused } from 'just-standards/sdk/firewall'
import { type PageProblem, pagesFound } from 'just-standards/sdk/links'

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
 * is a link check's). A page that answers the crawl but not a phone can't be measured: the item is an error, never a pass
 * on the other pages.
 */
export default async function viewport(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: PageProblem[] = []
  const unread: string[] = []
  const broken: string[] = []
  let read = 0
  let refusedSome = false
  for (const page of pages) {
    const path = pathOf(page.url)
    if (page.status !== 200) {
      broken.push(`${path} (${page.status})`)
      continue
    }
    const response = await get(page.final, { headers: { 'user-agent': withChecker(PHONE) } })
    if (response.status !== 200 || refused(response.status, response.headers)) {
      await response.body?.cancel()
      unread.push(`${path} (${response.status} to a phone)`)
      refusedSome ||= refused(response.status, response.headers)
      continue
    }
    read++
    const tags = (await select(await response.text(), 'meta[name]')).filter(tag => tag.attrs.name?.trim().toLowerCase() === 'viewport')
    const problem = problemOf(tags.map(tag => tag.attrs.content ?? ''))
    if (problem) problems.push({ page, said: `${path}: ${problem}` })
  }

  const skipped = [unread.length && `not read: ${some(unread, 3)}`, broken.length && `not pages: ${some(broken, 3)}`]
    .filter(Boolean)
    .map(part => `; ${part}`)
    .join('')
  const sample = `${read} pages read as a phone${skipped}`
  // what was read and found wrong stands; a pass has to cover every page, so one the phone couldn't read leaves it open
  if (problems.length)
    return {
      state: 'fail',
      evidence: `${some(
        problems.map(({ said }) => said),
        5,
      )} (${sample})`,
      ...pagesFound(problems),
    }
  if (unread.length)
    return {
      state: 'error',
      ...(refusedSome ? { reason: 'refused' as const } : {}),
      evidence: `${unread.length} of ${pages.length} pages couldn't be read as a phone (${sample})`,
    }
  return { state: 'pass', evidence: `every page has width=device-width and lets the visitor zoom (${sample})` }
}
