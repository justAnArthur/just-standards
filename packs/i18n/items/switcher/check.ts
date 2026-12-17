import { type Context, documentBase, type Outcome, pathOf, sameUrl, select } from 'just-standards/sdk'
import { alternatesOf, crawled, isOutcome, langOf, notMultilingual, primary, siteOf, switchTarget, type Site } from '../../locales.ts'

/** Inner pages whose switcher is read. */
const SAMPLE = 8
const SHOWN = 5

const isHome = (url: string, site: Site, base: string) => sameUrl(url, base) || site.locales.some(locale => sameUrl(locale.home, url))

/** The URL as the evidence shows it: its path on the site's own host, in full on another language's host. */
const shown = (url: string, base: string) => (new URL(url).host === new URL(base).host ? pathOf(url) : url)

/**
 * Where one inner page's switcher goes wrong: a link to the other language's home where the page has (or may have) a
 * counterpart. A site with one host per language links across hosts; the hosts are the ones the page's hreflang alternates
 * and the home page's put a language on. Where a language has a link to the page's counterpart, its links home beside it
 * are the fallback shown before the switcher hydrates, not a problem.
 */
export async function problemsOf(page: { url: string; final: string; html: string }, site: Site, base: string) {
  const own = primary(await langOf(page.html))
  const alternates = await alternatesOf(page.html, page.final)
  const hosts = [...alternates, ...site.locales.filter(locale => locale.via.includes('hreflang')).map(locale => ({ code: locale.code, href: locale.home }))]
  const known = site.locales.map(locale => locale.language)
  const from = documentBase(page.html, page.final)
  const targets = new Map<string, { code: string; href: string }[]>()
  for (const link of await select(page.html, 'a[href]')) {
    const target = switchTarget(link, from, base, known, hosts)
    if (!target || primary(target.code) === own) continue
    targets.set(primary(target.code), [...(targets.get(primary(target.code)) ?? []), target])
  }
  const problems: string[] = []
  for (const [language, links] of targets) {
    const alternate = alternates.find(a => primary(a.code) === language)
    // alternates that leave this language out say the page has no counterpart in it: home is the right place then
    if (alternates.length > 0 && !alternate) continue
    if (alternate && links.some(link => sameUrl(link.href, alternate.href))) continue
    for (const target of links) {
      if (!isHome(target.href, site, base)) continue
      if (!alternate) problems.push(`${pathOf(page.url)}: the ${target.code} link goes to that language's home, ${shown(target.href, base)}`)
      else if (!isHome(alternate.href, site, base)) {
        problems.push(
          `${pathOf(page.url)}: the ${target.code} link goes to ${shown(target.href, base)}, not to ${shown(alternate.href, base)}, its hreflang ${alternate.code}`,
        )
      }
    }
  }
  return { links: [...targets.values()].flat().length, problems }
}

/** On inner pages, the language switcher links to the same page in the other language, not to that language's home. */
export default async function switcherKeepsPage(ctx: Context): Promise<Outcome> {
  const site = await siteOf(ctx)
  if (isOutcome(site)) return site
  const single = notMultilingual(site)
  if (single) return single
  const base = ctx.asset.url as string
  const pages = await crawled(base)
  if (isOutcome(pages)) return pages
  const inner = pages.filter(page => !isHome(page.final, site, base)).slice(0, SAMPLE)
  const results = await Promise.all(inner.map(page => problemsOf(page, site, base)))
  const withSwitcher = results.filter(result => result.links > 0).length
  const problems = results.flatMap(result => result.problems)
  if (inner.length === 0) return { state: 'na', evidence: 'no inner pages in the crawl to read the switcher on' }
  // A switcher a visitor can't use without JavaScript, or none at all, is no way to the same page in another language.
  if (withSwitcher === 0)
    return {
      state: 'fail',
      evidence: `none of ${inner.length} inner pages has language switcher links in its HTML as served (render the switcher's links on the server)`,
    }
  const more = problems.length > SHOWN ? `; and ${problems.length - SHOWN} more` : ''
  if (problems.length > 0)
    return { state: 'fail', evidence: `${problems.slice(0, SHOWN).join('; ')}${more} (${withSwitcher} of ${inner.length} inner pages have switcher links)` }
  return {
    state: 'pass',
    evidence: `the switcher keeps the page on ${withSwitcher} of ${inner.length} inner pages (the rest have no switcher links as served)`,
  }
}
