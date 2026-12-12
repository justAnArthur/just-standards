import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { compatibleLanguages, DETECTABLE, detectLanguage, languageWords } from 'just-standards/sdk/language'
import { isLanguage, langOf, primary } from 'just-standards/sdk/locales'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

const names = new Intl.DisplayNames(['en'], { type: 'language' })
const named = (code: string) => `${names.of(code) ?? code} (${code})`
/** The copy's language must count this many times the declared language's common words to call the tag wrong. */
const CLEAR_MARGIN = 2

/**
 * On every crawled page, `<html lang>` is a real language tag (`sk`, `en-GB`; not `xx`, `sk_SK` or blank), and the copy is
 * written in that language: a page whose text reads clearly as another language (by its common words) fails. Judged only
 * where the detector knows the declared language, and never between close languages it can't tell apart on a short page
 * (Norwegian and Danish, Czech and Slovak).
 *
 * WCAG 3.1.1 asks for the page's default language, the one it uses most. A passage in another language (an English SEO
 * block under a Slovak page) is 3.1.2, Language of Parts, which a person checks: the page fails only when the other
 * language also writes most of its words, by a clear margin, menus and listings counted, not only its prose.
 */
export default async function htmlLang(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: string[] = []
  const declared = new Map<string, number>()
  let compared = 0
  for (const page of pages) {
    const path = pathOf(page.url)
    const lang = await langOf(page.html)
    if (!lang) {
      problems.push(`${path}: no <html lang>`)
      continue
    }
    if (!isLanguage(lang) || lang.includes('_')) {
      problems.push(`${path}: lang="${lang}" is not a language tag${lang.includes('_') ? ` (write ${lang.replace('_', '-')})` : ''}`)
      continue
    }
    const own = primary(lang)
    declared.set(own, (declared.get(own) ?? 0) + 1)
    if (!DETECTABLE.includes(own)) continue
    const text = await visibleText(page.html)
    const found = detectLanguage(text)
    if (!found) continue
    compared++
    if (compatibleLanguages(found.language, own)) continue
    // against the declared language alone, by a clear margin
    if (detectLanguage(text, [found.language, own], CLEAR_MARGIN)?.language !== found.language) continue
    // and it writes most of the page, not only a passage of prose
    const words = languageWords(text, found.language, own)
    if ((words[found.language] ?? 0) < CLEAR_MARGIN * (words[own] ?? 0)) continue
    problems.push(`${path}: lang="${lang}", but the copy reads as ${named(found.language)}`)
  }

  const sample = `${pages.length} pages, ${compared} with enough text to tell the language`
  if (problems.length) return { state: 'fail', evidence: `${some(problems, 6)} (${sample})` }
  const langs = [...declared].map(([code, count]) => `${code} ×${count}`).join(', ')
  return { state: 'pass', evidence: `every page declares its language, and the copy is in it: ${langs} (${sample})` }
}
