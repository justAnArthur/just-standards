import { type Link, legalLinks, type Words } from 'just-standards/sdk/links'
import { readLanguage } from 'just-standards/sdk/legal'
import { visibleText } from 'just-standards/sdk/text'

/**
 * A page's links to a legal page (`words`), and the language the page is read in: its `<html lang>`, unless it links
 * the legal page only in another language and its text is plainly written in that one (`lang="en"` on a Slovak shop
 * that links "Ochrana súkromia"). The law asks for the policy in the language visitors read.
 */
export async function legalLinksOf(html: string, links: Link[], words: Words, href: RegExp, not?: RegExp) {
  const text = await visibleText(html)
  const declared = readLanguage(html, text)
  const found = legalLinks(links, words, href, declared, not)
  if (found.named.length || !found.also.length) return { ...found, lang: declared }
  const linked = Object.entries(words).find(([lang, pattern]) => lang !== '*' && pattern.test((found.also[0] as Link).text))?.[0]
  if (!linked || readLanguage(html, text, linked) !== linked) return { ...found, lang: declared }
  return { ...legalLinks(links, words, href, linked, not), lang: linked }
}
