import { unlessUnread } from 'just-standards/sdk/links'
import { type Context, get, type Outcome, sameUrl, streamed } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { DETECTABLE, detectLanguage } from 'just-standards/sdk/language'
import { visibleText } from 'just-standards/sdk/text'
import { isOutcome, langOf, type Locale, notMultilingual, primary, siteOf } from '../../locales.ts'

const names = new Intl.DisplayNames(['en'], { type: 'language' })

/** Two homes sharing this much of their words are one copy under two langs; a switcher's label or a menu doesn't change it. */
const SAME = 0.85
const MIN_WORDS = 20

const wordsOf = (text: string) => new Set((text.toLowerCase().match(/\p{L}{3,}/gu) ?? []) as string[])
function alike(a: Set<string>, b: Set<string>) {
  if (a.size < MIN_WORDS || b.size < MIN_WORDS) return false
  const shared = [...a].filter(word => b.has(word)).length
  return shared / (a.size + b.size - shared) >= SAME
}

type Answer = { problem: string } | { blocked: string } | { text: string } | { note: string }

/**
 * A locale's home: what's wrong with it, or its visible text when it answers 200 in its own language. A redirect to another
 * of the site's language homes is reported, not failed: it may be a redirect by the visitor's country or language, which
 * the checker's location gets and crawlers from elsewhere don't.
 */
async function homeOf(locale: Locale, others: Locale[]): Promise<Answer> {
  let response: Response
  try {
    response = await get(locale.home)
  } catch (error) {
    return { problem: `${locale.code} (${locale.home}, from ${locale.via.join(', ')}) did not respond (${(error as Error).message})` }
  }
  const turnedAway = refusal(response)
  if (turnedAway) {
    await response.body?.cancel()
    return { blocked: `${locale.code} (${locale.home}): ${turnedAway}` }
  }
  const where = response.url && response.url !== locale.home ? ` (redirected to ${response.url})` : ''
  if (response.status !== 200) {
    await response.body?.cancel()
    return { problem: `${locale.code} (${locale.home}, from ${locale.via.join(', ')}) answered ${response.status}${where}` }
  }
  const html = /html/.test(response.headers.get('content-type') ?? '') ? streamed(await response.text()) : ''
  const lang = html ? await langOf(html) : undefined
  if (lang && primary(lang) !== locale.language) {
    const landed = where && others.find(other => other.language === primary(lang) && sameUrl(other.home, response.url))
    if (landed) return { note: `${locale.code} (${locale.home}) redirects to ${landed.code}'s home from the checker's location` }
    return { problem: `${locale.code} (${locale.home}) serves a page in <html lang="${lang}">${where}` }
  }
  return { text: html ? await visibleText(html) : '' }
}

/**
 * Every language the home page declares (its lang, hreflang alternates, switcher links) has a home that answers 200 in it:
 * its `<html lang>` says so, its copy reads as that language, and it isn't another language's home under a new lang.
 */
export default async function localesReachable(ctx: Context): Promise<Outcome> {
  const site = await siteOf(ctx)
  if (isOutcome(site)) return site
  const single = notMultilingual(site)
  if (single) return single
  const answers = await Promise.all(site.locales.map(locale => homeOf(locale, site.locales)))
  const notes = answers.flatMap(answer => ('note' in answer ? [answer.note] : []))
  const refused = answers.flatMap(answer => ('blocked' in answer ? [answer.blocked] : []))

  const problems = answers.flatMap(answer => ('problem' in answer ? [answer.problem] : []))
  const languages = site.locales.map(locale => locale.language)
  const texts = new Map<string, Set<string>>()
  site.locales.forEach((locale, i) => {
    const answer = answers[i]
    if (!answer || !('text' in answer) || !answer.text) return
    const words = wordsOf(answer.text)
    const same = [...texts].find(([, other]) => alike(words, other))
    if (same) problems.push(`${locale.code} (${new URL(locale.home).pathname}) shows the same copy as ${same[0]}: not translated`)
    else texts.set(locale.code, words)
    // the detector knows the stopwords of some languages: a home in another (Romanian, Thai) can't be read, and would
    // read as whichever known language it resembles
    const known = [...new Set(languages)].filter(language => DETECTABLE.includes(language))
    const read = known.includes(locale.language) ? detectLanguage(answer.text, known) : undefined
    if (read && read.language !== locale.language) {
      problems.push(`${locale.code} (${new URL(locale.home).pathname}) is written in ${names.of(read.language) ?? read.language}`)
    }
  })
  const codes = site.locales.map(locale => locale.code).join(', ')
  const also = notes.length ? `; to improve: ${notes.join('; ')}` : ''
  if (problems.length > 0) return unlessUnread({ state: 'fail', evidence: `${problems.join('; ')} (declared: ${codes})${also}` }, refused, 'wrong')
  const met: Outcome = {
    state: 'pass',
    evidence: `${site.locales.map(locale => `${locale.code} ${new URL(locale.home).pathname}`).join(', ')}: each answers 200 in its language, with its own copy${also}`,
  }
  return unlessUnread(met, refused, 'missing')
}
