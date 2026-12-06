import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { detectLanguage } from 'just-standards/sdk/language'
import { isLanguage, langOf, primary } from 'just-standards/sdk/locales'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

const names = new Intl.DisplayNames(['en'], { type: 'language' })
const named = (code: string) => `${names.of(code) ?? code} (${code})`

/**
 * On every crawled page, `<html lang>` is a real language tag (`sk`, `en-GB`; not `xx`, `sk_SK` or blank), and the copy is
 * written in that language: a page whose text reads clearly as another language (by its common words) fails.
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
    const found = detectLanguage(await visibleText(page.html))
    if (!found) continue
    compared++
    if (found.language !== own) problems.push(`${path}: lang="${lang}", but the copy reads as ${named(found.language)}`)
  }

  const sample = `${pages.length} pages, ${compared} with enough text to tell the language`
  if (problems.length) return { state: 'fail', evidence: `${some(problems, 6)} (${sample})` }
  const langs = [...declared].map(([code, count]) => `${code} ×${count}`).join(', ')
  return { state: 'pass', evidence: `every page declares its language, and the copy is in it: ${langs} (${sample})` }
}
