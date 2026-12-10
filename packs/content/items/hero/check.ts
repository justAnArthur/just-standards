import { ai, type Context, decode, type Outcome, streamed } from 'just-standards/sdk'
import { homePage, short } from 'just-standards/sdk/site'

/**
 * Elements a visitor doesn't see on the first screen: hidden, moved off the screen, shrunk to nothing, or text for
 * screen readers only. A heading inside one is written for crawlers or the judge, not for people.
 */
const UNSEEN = [
  'script, style, noscript, template, svg, head',
  '[hidden], [aria-hidden="true" i]',
  '[style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i]',
  '[style*="opacity:0;" i], [style*="opacity: 0;" i], [style$="opacity:0" i], [style$="opacity: 0" i]',
  '[style*="font-size:0" i], [style*="font-size: 0" i], [style*="-999px" i], [style*="-9999px" i], [style*="-10000px" i], [style*="-99999px" i], [style*="-100vw" i]',
  '[style*="clip:rect(0" i], [style*="clip: rect(0" i]',
  '[class~="sr-only"], [class~="visually-hidden"], [class~="screen-reader-text"]',
].join(', ')
const ACTION = 'button, a[href][role="button" i], a[href][class*="btn" i], a[href][class*="button" i], a[href][class*="cta" i], input[type="submit" i]'

export interface FirstScreen {
  /** the first `<h1>` a visitor sees */
  heading?: string
  /** `<h1>`s with text that a visitor doesn't see */
  hiddenHeadings: string[]
  /** the first visible buttons and button-like links */
  actions: string[]
}

/** The home page's visible heading and calls to action as served. */
export async function firstScreen(html: string): Promise<FirstScreen> {
  let hidden = 0
  let heading: string | undefined
  let inHeading: 'shown' | 'hidden' | undefined
  let current = ''
  const hiddenHeadings: string[] = []
  const actions: string[] = []
  let action: number | undefined
  const clean = (text: string) => decode(text).replace(/\s+/g, ' ').trim()
  // whether the element being opened is itself unseen: its end tag handler is then the h1's, which must close both
  let selfUnseen = false
  await new HTMLRewriter()
    .on('*', { element: () => void (selfUnseen = false) })
    .on(UNSEEN, {
      element(element) {
        hidden++
        if (element.selfClosing || !element.canHaveContent) hidden--
        else {
          selfUnseen = true
          element.onEndTag(() => void hidden--)
        }
      },
    })
    .on('h1', {
      element(element) {
        if (inHeading || !element.canHaveContent) return
        const unseen = selfUnseen
        inHeading = hidden ? 'hidden' : 'shown'
        current = ''
        // a second end tag handler replaces the first: this one also undoes the unseen count
        element.onEndTag(() => {
          const text = clean(current)
          if (text && inHeading === 'hidden') hiddenHeadings.push(text)
          if (text && inHeading === 'shown' && heading === undefined) heading = text
          inHeading = undefined
          if (unseen) hidden--
        })
      },
    })
    .on(ACTION, {
      element(element) {
        if (hidden || actions.length >= 5) return
        actions.push(clean(element.getAttribute('aria-label') ?? element.getAttribute('value') ?? ''))
        if (!element.canHaveContent) return
        action = actions.length - 1
        element.onEndTag(() => void (action = undefined))
      },
    })
    .onDocument({
      text(chunk) {
        if (inHeading) current += chunk.text
        if (action !== undefined && !hidden) actions[action] += chunk.text
      },
    })
    .transform(new Response(html))
    .text()
  return { heading, hiddenHeadings, actions: actions.map(clean).filter(Boolean) }
}

/** What the judge is asked: the heading, the line under it and the buttons only, as the engine extracts them. */
const PROMPT = `Judge only the HEADING, SUBHEADING and ACTIONS fields of the home page below: the first screen. Ignore the rest of its text.
Pass only if a stranger could tell from those three fields alone (1) what the product or company is, (2) who it is for, and (3) what to do next.
Fail when any of the three is missing, or only implied through jargon or slogans. Name what is missing; in \`quote\`, copy the heading exactly.`

/**
 * The first screen says what the site offers, to whom, and what to do next. In code: a visible `<h1>` (not hidden or
 * moved off the screen) and a visible call to action. Then an AI judges the heading, the line under it and the buttons.
 */
export default async function hero(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const screen = await firstScreen(streamed(await response.text()))
  const hiddenNote = screen.hiddenHeadings.length ? ` (an h1 a visitor doesn't see doesn't count: "${short(screen.hiddenHeadings[0] as string)}")` : ''
  if (!screen.heading) return { state: 'fail', evidence: `the home page has no visible h1 as served${hiddenNote}` }
  if (screen.actions.length === 0)
    return { state: 'fail', evidence: `the first screen under "${short(screen.heading)}" has no visible button or call to action` }
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: PROMPT, pages: ['/'] }, ctx)
  return { ...outcome, evidence: `${outcome.evidence}${hiddenNote}` }
}
