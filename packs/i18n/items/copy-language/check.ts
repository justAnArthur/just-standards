import { ai, type Context, type Outcome, pathOf, sameUrl } from 'just-standards/sdk'
import { DETECTABLE, detectLanguage } from 'just-standards/sdk/language'
import { visibleText } from 'just-standards/sdk/text'
import { crawled, isOutcome, langOf, type Locale, notMultilingual, primary, siteOf } from '../../locales.ts'

/** Languages read, and pages per language besides its home: the model reads every page whole. */
const LANGUAGES = 4
const INNER = 1

const names = new Intl.DisplayNames(['en'], { type: 'language' })

/** Per language: its home, and inner pages from the crawl whose `<html lang>` is that language. */
export async function samplesOf(locales: Locale[], pages: { url: string; final: string; html: string }[], inner = INNER) {
  const langs = await Promise.all(pages.map(page => langOf(page.html)))
  return locales.slice(0, LANGUAGES).map(locale => ({
    locale,
    pages: [
      locale.home,
      ...pages
        .filter((page, i) => primary(langs[i]) === locale.language && !locales.some(other => sameUrl(other.home, page.final)))
        .slice(0, inner)
        .map(page => page.final),
    ],
  }))
}

/**
 * Every crawled page in one of the site's languages, read by its common words: a page whose copy reads as another of the
 * site's languages than its `<html lang>` is untranslated. Cheap, so it reads the whole crawl before the AI reads a few.
 */
export async function mismatchesOf(locales: Locale[], pages: { url: string; html: string }[]) {
  // only languages the detector knows: a page in another (Romanian, Thai) would read as whichever known one it resembles
  const languages = [...new Set(locales.map(locale => locale.language))].filter(language => DETECTABLE.includes(language))
  const problems: string[] = []
  for (const page of pages) {
    const own = primary(await langOf(page.html))
    if (!languages.includes(own)) continue
    const read = detectLanguage(await visibleText(page.html), languages)
    if (read && read.language !== own)
      problems.push(`${pathOf(page.url)}: <html lang="${own}">, but the copy is in ${names.of(read.language) ?? read.language}`)
  }
  return problems
}

/** Why languages couldn't be read, as one reason: a pause for the budget doesn't hide another cause; causes that differ have none. */
export function reasonAmong(outcomes: Pick<Outcome, 'reason'>[]) {
  const reasons = new Set(outcomes.map(o => o.reason))
  if (reasons.size > 1) reasons.delete('budget')
  return reasons.size === 1 ? [...reasons][0] : undefined
}

/** For each language, an AI reads its home and a page of the crawl in it: the visible text is in that language, with its diacritics. */
export default async function copyLanguage(ctx: Context): Promise<Outcome> {
  const site = await siteOf(ctx)
  if (isOutcome(site)) return site
  const single = notMultilingual(site)
  if (single) return single
  const pages = await crawled(ctx.asset.url as string)
  if (isOutcome(pages)) return pages
  const mismatched = await mismatchesOf(site.locales, pages)
  if (mismatched.length)
    return {
      state: 'fail',
      evidence: `${mismatched.slice(0, 5).join('; ')}${mismatched.length > 5 ? `; and ${mismatched.length - 5} more` : ''} (${pages.length} pages read)`,
    }
  const template = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()

  const outcomes = await Promise.all(
    (await samplesOf(site.locales, pages)).map(async ({ locale, pages }) => {
      const language = `${names.of(locale.language)} (${locale.code})`
      const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: template.replaceAll('{language}', language), pages }, ctx)
      return { ...outcome, evidence: `${locale.code}: ${outcome.evidence} (read ${pages.map(pathOf).join(', ')})` }
    }),
  )
  const state = outcomes.some(o => o.state === 'fail') ? 'fail' : outcomes.some(o => o.state === 'error') ? 'error' : 'pass'
  const shown = state === 'pass' ? outcomes : outcomes.filter(o => o.state === state)
  const cost = outcomes.reduce((sum, o) => sum + (o.cost_usd ?? 0), 0)
  const reason = state === 'error' ? reasonAmong(outcomes.filter(o => o.state === 'error')) : undefined
  return { state, ...(reason ? { reason } : {}), evidence: shown.map(o => o.evidence).join(' | '), ...(cost ? { cost_usd: cost } : {}) }
}
