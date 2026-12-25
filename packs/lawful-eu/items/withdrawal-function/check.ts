import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { linksOf } from 'just-standards/sdk/links'
import { sellsToBusinessesOnly } from '../../businesses-only.ts'
import { salesSign } from '../../sells.ts'
import { crawledSite } from 'just-standards/sdk/site'

const SHOWN = 3

/**
 * The label Art. 11a prescribes, or its unambiguous equivalents, in the languages of the national transpositions:
 * "withdraw from contract here", "Vertrag widerrufen", "odstúpiť od zmluvy tu", "se rétracter du contrat ici".
 * Lowercased before it is matched.
 */
export const LABEL =
  /withdraw(?:al)? from (?:the |this |your )?(?:contract|order|purchase)|withdraw (?:your |an? )?(?:contract|order|purchase)|vertrag(?:e)? (?:hier )?widerrufen|widerruf (?:hier )?erklären|odstúpiť od zmluvy|odstoupit od smlouvy|rétracter du contrat|exercer (?:mon|votre) droit de rétractation|herroep(?:en|ing)? (?:de |van de )?overeenkomst|overeenkomst (?:hier )?herroepen|recedere dal contratto|desistir del contrato|odstąpić od umowy|elállok a szerződéstől|elállás a szerződéstől|fortryd (?:aftalen|købet)|ångra (?:avtalet|köpet)|peru(?:a|uta) sopimus|resolver o contrato|retragere din contract|retrag(?:e|eți) din contract/
/** Information about withdrawal is not the function: the instructions, the right, the model form, a policy page. */
const NOT_FUNCTION = /belehrung|widerrufsrecht|muster|formular|poučenie|vzor|formulár|information|instructions|policy|richtlinie|conditions|right of/

/** The links and buttons of a page whose visible label is the withdrawal function's, with their label. */
export async function functionsOn(html: string, base: string) {
  const links = (await linksOf(html, base)).map(link => ({ label: link.text, where: link.href }))
  const buttons = (await select(html, 'button, [role="button"], input[type="submit"], input[type="button"]')).map(button => ({
    label: (button.text || button.attrs.value || button.attrs['aria-label'] || '').replace(/\s+/g, ' ').trim(),
    where: base,
  }))
  return [...links, ...buttons].filter(({ label }) => {
    const lower = label.toLowerCase()
    return label.length <= 80 && LABEL.test(lower) && !NOT_FUNCTION.test(lower)
  })
}

/**
 * A site that sells shows, on its pages, a link or button labelled as the withdrawal function (Art. 11a): "withdraw
 * from contract here" or the national equivalent. A site that shows no sign of selling makes no distance contracts the
 * check can see, and one that says it sells to businesses only makes them with no consumer: not applicable.
 */
export default async function withdrawalFunction({ asset }: Context): Promise<Outcome> {
  const site = await crawledSite({ asset })
  if (!('home' in site)) return site
  const { home, read } = site
  if (await rendersInBrowser(home.html))
    return {
      state: 'error',
      evidence: `${home.url} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const links = await linksOf(home.html, home.final)
  const sells = await salesSign(home.html, links, home.final)
  if (!sells)
    return {
      state: 'na',
      evidence:
        'the home page shows no sign of selling (no price of its own, cart, checkout, booking, price list or priced Product/Offer data): no distance contracts to withdraw from',
    }

  const shown: { page: string; label: string }[] = []
  for (const page of read) {
    const found = (await functionsOn(page.html, page.final))[0]
    if (found) shown.push({ page: pathOf(page.url), label: found.label })
  }
  const first = shown[0]
  if (!first) {
    const businesses = await sellsToBusinessesOnly(home.html, links, home.final)
    if (businesses) return { state: 'na', evidence: `the site sells (${sells}), to businesses only ("${businesses}"): the right to withdraw is a consumer's` }
    return {
      state: 'fail',
      evidence: `the site sells (${sells}), and none of ${read.length} pages shows a "withdraw from contract here" link or button (Vertrag widerrufen, odstúpiť od zmluvy tu)`,
    }
  }
  const missing = read.length - shown.length
  const where = missing
    ? `on ${shown.length} of ${read.length} pages (${shown
        .slice(0, SHOWN)
        .map(entry => entry.page)
        .join(', ')})`
    : `on all ${read.length} pages checked`
  return { state: 'pass', evidence: `"${first.label}" is shown ${where}` }
}
