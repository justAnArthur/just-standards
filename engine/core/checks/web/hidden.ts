import { decode } from './html.ts'

/**
 * An inline declaration that hides its element from everyone, `display: none` or `visibility: hidden`, written first or
 * after another one with any spacing (newlines and tabs included): not `content-visibility: hidden`, whose name ends the
 * same and which collapses a closed accordion panel whose text find in page and search engines still reach.
 */
const HIDING = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/i

/** Whether an element's inline `style` hides it, read as a browser would: entities decoded, spacing ignored. */
export const hidesByStyle = (style: string | null) => !!style && HIDING.test(decode(style))

/**
 * Tracks how deep a rewriter is inside unseen elements: those `selector` matches and those their inline style hides.
 * A selector can't read a declaration with free spacing, so a styled element is judged by `hidesByStyle`. An element keeps
 * only the last end-tag handler registered on it, so each element is counted once, by whichever matches first.
 */
export function unseenDepth(rewriter: HTMLRewriter, selector: string) {
  const depth = { value: 0 }
  let counted = false
  const enter = (element: HTMLRewriterTypes.Element) => {
    counted = true
    depth.value++
    // a void or self-closing element has no end tag to wait for
    if (element.selfClosing || !element.canHaveContent) depth.value--
    else element.onEndTag(() => void depth.value--)
  }
  rewriter
    .on('*', {
      element() {
        counted = false
      },
    })
    .on(selector, { element: enter })
    .on('[style]', {
      element(element) {
        if (!counted && hidesByStyle(element.getAttribute('style'))) enter(element)
      },
    })
  return depth
}
