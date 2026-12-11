import { decode } from './html.ts'

/**
 * An inline declaration that hides its element from everyone, `display: none` or `visibility: hidden` (or `collapse`),
 * written first or after another one with any spacing (newlines and tabs included): not `content-visibility: hidden`,
 * whose name ends the same and which collapses a closed accordion panel whose text find in page and search engines reach.
 */
const HIDING = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!\s*important\s*)?(?:;|$)/i

/** Whether an element's inline `style` (or a rule's declarations) hides it, read as a browser would: entities decoded, comments and spacing ignored. */
export const hidesByStyle = (style: string | null) => !!style && HIDING.test(decode(style).replace(/\/\*[\s\S]*?\*\//g, ''))

type Element = HTMLRewriterTypes.Element

/**
 * Tracks how deep a rewriter is inside unseen elements: those `selector` matches and those their inline style hides (a
 * selector can't read a declaration with free spacing, so a styled element is judged by `hidesByStyle`).
 *
 * An element keeps only the last end-tag handler registered on it, so this registers the one handler, first, and every
 * other handler on the same rewriter adds what it runs at the end tag through `onEnd`, never `element.onEndTag`: a hidden
 * `<title>` or JSON-LD script then still closes, and the depth still drops.
 */
export function unseenDepth(rewriter: HTMLRewriter, selector: string) {
  let ends: (() => void)[] = []
  let counted = false
  const onEnd = (element: Element, run: () => void) => {
    // a void or self-closing element has no end tag to wait for
    if (element.selfClosing || !element.canHaveContent) run()
    else ends.push(run)
  }
  const depth = { value: 0, onEnd }
  const enter = (element: Element) => {
    counted = true
    depth.value++
    onEnd(element, () => void depth.value--)
  }
  rewriter
    .on('*', {
      element(element) {
        counted = false
        const own: (() => void)[] = []
        ends = own
        if (!element.selfClosing && element.canHaveContent) element.onEndTag(() => own.forEach(run => run()))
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
