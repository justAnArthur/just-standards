import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { compatibleLanguages, DETECTABLE, detectLanguage, languageWords } from 'just-standards/sdk/language'
import { isLanguage, langOf, primary } from 'just-standards/sdk/locales'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

const names = new Intl.DisplayNames(['en'], { type: 'language' })
const named = (code: string) => `${names.of(code) ?? code} (${code})`
const weigh = (words: Record<string, number>, theirs: string, ours: string) => ({ theirs: words[theirs] ?? 0, ours: words[ours] ?? 0 })
/**
 * Another language must write this many times the declared language's words to call the tag wrong. Between once and
 * this, it may be the one the page uses most, or not: the check can't tell, and says so (error), never passes.
 */
const CLEAR_MARGIN = 2

/**
 * On every crawled page, `<html lang>` is a real language tag (`sk`, `en-GB`; not `xx`, `sk_SK` or blank), and the copy is
 * written in that language: a page whose text reads clearly as another language (by its common words) fails. Judged only
 * where the detector knows the declared language, and never between close languages it can't tell apart, on any page
 * (Norwegian and Danish, Czech and Slovak): a Czech page declared sk is never caught, and the item's manual list says so.
 *
 * WCAG 3.1.1 asks for the page's default language, "the language which is used most". The words each language writes
 * are counted alike, by its common words the other lacks: the page passes when the declared language writes at least as
 * many as the other, fails when the other writes CLEAR_MARGIN times as many, and in between is an error: it can't
 * tell which the page uses most. A short passage in another language is 3.1.2, Language of Parts, a person's.
 */
export default async function htmlLang(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: string[] = []
  const unsettled: string[] = []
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
    // the language that reads clearest, by any margin: a near tie with the declared one is weighed below, not passed
    // enough common words to tell any language at all
    if (!detectLanguage(text, DETECTABLE, 1)) continue
    compared++
    // the declared language weighed against each other one, whichever reads clearest: the detector counts a word at
    // most a few times, so a declared language that wins it narrowly may still write far less of the page
    const [other] = DETECTABLE.filter(language => !compatibleLanguages(language, own))
      .map(language => ({ language, ...weigh(languageWords(text, language, own), language, own) }))
      .sort((a, b) => b.theirs - a.theirs)
    if (!other || other.theirs <= other.ours) continue
    if (other.theirs >= CLEAR_MARGIN * other.ours) problems.push(`${path}: lang="${lang}", but the copy reads as ${named(other.language)}`)
    else
      unsettled.push(
        `${path}: lang="${lang}", and ${named(other.language)} writes about as much of the copy (${other.theirs} of its common words to ${other.ours})`,
      )
  }

  const sample = `${pages.length} pages, ${compared} with enough text to tell the language`
  const open = unsettled.length ? `; can't tell which language the page uses most on ${some(unsettled, 3)}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems, 6)}${open} (${sample})` }
  if (unsettled.length) return { state: 'error', evidence: `can't tell which language the page uses most on ${some(unsettled, 6)} (${sample})` }
  const langs = [...declared].map(([code, count]) => `${code} ×${count}`).join(', ')
  return { state: 'pass', evidence: `every page declares its language, and the copy is in it: ${langs} (${sample})` }
}
