// What a page says itself, without the menu, header and footer every page of a site repeats: shared by about and prices.
import { visibleText } from 'just-standards/sdk/text'

/** The visible text of a page without its navigation, header and footer; a `<header>` inside `<main>` is the page's own. */
export async function ownText(html: string) {
  let main = 0
  const own = new HTMLRewriter()
    .on('main, [role="main" i]', {
      element(element) {
        if (element.selfClosing || !element.canHaveContent) return
        main++
        element.onEndTag(() => void main--)
      },
    })
    .on('nav, [role="navigation" i]', { element: element => void element.remove() })
    .on('header, footer, [role="banner" i], [role="contentinfo" i]', { element: element => void (main || element.remove()) })
    .transform(new Response(html))
  return visibleText(await own.text())
}
