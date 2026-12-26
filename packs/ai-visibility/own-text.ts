// What a page says itself, without the menu, header and footer every page of a site repeats: shared by about and prices.
import { visibleText } from 'just-standards/sdk/text'

const [START, END] = ['zzstandardsmainzz', 'zzstandardsendzz']
/** Less than this inside `<main>` is a loading message or a lone heading: the page is then read around its furniture. */
const MIN_MAIN = 40

/** The visible text of a page's `<main>`, else of the page without its navigation, header and footer. */
export async function ownText(html: string) {
  let depth = 0
  const marked = await new HTMLRewriter()
    .on('nav, [role="navigation" i]', { element: element => void element.remove() })
    .on('main, [role="main" i]', {
      element(element) {
        if (element.selfClosing || !element.canHaveContent) return
        if (depth++ === 0) {
          element.prepend(` ${START} `)
          element.append(` ${END} `)
        }
        element.onEndTag(() => void depth--)
      },
    })
    .transform(new Response(html))
    .text()
  const main = (await visibleText(marked))
    .split(START)
    .slice(1)
    .map(part => part.split(END)[0])
    .join(' ')
    .trim()
  if (main.length >= MIN_MAIN) return main
  const bare = new HTMLRewriter()
    .on('nav, header, footer, [role="navigation" i], [role="banner" i], [role="contentinfo" i]', { element: element => void element.remove() })
    .transform(new Response(html))
  return visibleText(await bare.text())
}
