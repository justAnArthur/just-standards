import { type Context, get, type Outcome, pathOf, select, streamed } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { hostOf, pagesFound } from 'just-standards/sdk/links'
import { anchorsOf, decoded, homePage, isHome, short } from 'just-standards/sdk/site'
import { ownText } from '../../own-text.ts'

/** What sites call the page or section about themselves, as the start of its label: "About Acme", never "Ask about a room". */
const LABELS = [
  // en
  /about(?! (?:cookies|privacy|delivery|shipping|payments?|this)\b)|who we are|our (?:story|company|team|history|mission|hotel|shop|family)|meet the team|(?:the )?(?:hotel|company|team|history)$/u,
  // de
  /über (?:uns|mich)|ueber uns|wer wir sind|unsere? (?:geschichte|team|unternehmen|hotel|betrieb)|(?:unternehmen|firma|team|geschichte|das hotel|philosophie)$/u,
  // sk, cs
  /o (?:nás|mne|mně|spoločnosti|společnosti|firme|firmě|hoteli|hotelu|projekte|projektu)(?!\p{L})|(?:kto sme|kdo jsme)|náš (?:príbeh|příběh|tím|tým|hotel)|(?:spoločnosť|společnost|firma|tím|tým|história|historie)$/u,
  // pl, hu
  /o (?:nas|mnie|firmie)(?!\p{L})|kim jesteśmy|(?:zespół|historia)$|rólunk|bemutatkozás|kik vagyunk|cégünk/u,
  // fr, es, it, pt, ro
  /à propos|a propos|qui sommes|notre (?:histoire|équipe|hôtel|maison)|l['’](?:entreprise|équipe|hôtel)$|sobre (?:nosotros|mí|nós)|sobre$|qui[eé]nes somos|nosotros|nuestra historia|chi (?:siamo|sono)|la nostra storia|azienda$|quem somos|despre (?:noi|mine)/u,
  // nl, da, sv, no, fi, is
  /over (?:ons|mij)|wie (?:zijn wij|we zijn)|ons verhaal|om (?:os|mig|oss|meg)(?!\p{L})|hvem er vi|vilka är vi|tietoa meistä|meistä|yritys$|um (?:okkur|fyrirtækið)/u,
]
const LABEL = new RegExp(`^(?:(?:read |learn )?more |viac |více |mehr )?(?:${LABELS.map(({ source }) => source).join('|')})`, 'iu')
const PATH =
  /\/(?:about|about-?us|who-we-are|our-story|ueber-uns|uber-uns|o-nas|o-mne|o-firme|kto-sme|kdo-jsme|rolunk|a-propos|qui-sommes-nous|sobre(?:-nosotros)?|quienes-somos|chi-siamo|over-ons|om-os|om-oss|um-okkur|despre-noi)(?:\.\w{2,5})?\/?$/i
/** A label longer than this is a headline ("About the best cars of the last ten years"), not a menu's entry. */
const MAX_LABEL = 30
/** Characters of text an about page has at least: a sentence, in any script. */
const MIN_TEXT = 60

const plain = (text: string) => text.replace(/\s+/g, ' ').trim()
const named = (text: string) => plain(text).length <= MAX_LABEL && LABEL.test(plain(text))

/**
 * The site says who is behind it: a page about it that the home page links and that says something, or a section of the
 * home page. Where neither is found a person looks: the home page may say it in its own words. A page that is linked and dead
 * or empty is not met.
 */
export default async function about(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const home = response.url || (ctx.asset.url as string)
  const html = streamed(await response.text())
  if (await rendersInBrowser(html)) return { state: 'error', evidence: `${home} is empty until its scripts run, so its links couldn't be read` }

  const links = (await anchorsOf(html)).flatMap(link => {
    if (!URL.canParse(link.href, home)) return []
    const url = new URL(link.href, home)
    if (!/^https?:$/.test(url.protocol) || hostOf(url.href) !== hostOf(home)) return []
    return [{ url, text: link.text }]
  })
  const called = links.filter(({ text }) => named(text))
  const found = called.find(({ url }) => PATH.test(url.pathname)) ?? links.find(({ url }) => PATH.test(url.pathname)) ?? called[0]
  if (!found || isHome(found.url.href, home)) {
    // a section of the home page: one the menu leads to, or its own heading
    const id = decoded(found?.url.hash.slice(1) ?? '')
    if (id && (await select(html, '[id]')).some(({ attrs }) => attrs.id === id))
      return { state: 'pass', evidence: `the home page has a part about the site ("${short(found!.text)}")` }
    const heading = (await select(html, 'h1, h2, h3')).find(({ text }) => named(text))
    if (heading) return { state: 'pass', evidence: `the home page has a part about the site ("${short(plain(heading.text))}")` }
    // a small site often says it in its first lines ("We are a family guesthouse"), which code can't tell from a slogan
    return {
      state: 'manual',
      evidence: 'the home page has no link to an "About us" page and no part called so: look whether its own text says who runs the site',
    }
  }

  const { url } = found
  url.hash = ''
  let page: Response
  try {
    page = await get(url.href)
  } catch (error) {
    return { state: 'error', evidence: `${pathOf(url.href)} did not respond (${(error as Error).message})` }
  }
  const shut = refusal(page)
  if (shut || page.status !== 200) {
    await page.body?.cancel()
    if (shut) return { state: 'error', reason: 'refused', evidence: `${pathOf(url.href)}: ${shut}` }
    if (page.status >= 500) return { state: 'error', reason: 'unavailable', evidence: `${pathOf(url.href)} answered ${page.status}` }
    return {
      state: 'fail',
      evidence: `the link "${short(found.text)}" on the home page leads to ${pathOf(url.href)}, which isn't there (${page.status})`,
      ...pagesFound([{ page: { url: home } }]),
    }
  }
  const body = streamed(await page.text())
  const length = (await ownText(body)).length
  if (length >= MIN_TEXT) return { state: 'pass', evidence: `${pathOf(url.href)} ("${short(found.text)}") says who is behind the site` }
  if (/<script\b/i.test(body) && length < 20) return { state: 'error', evidence: `${pathOf(url.href)} is empty until its scripts run, so it couldn't be read` }
  return {
    state: 'fail',
    evidence: `the page ${pathOf(url.href)} ("${short(found.text)}") is almost empty: besides the menu and footer it has ${length} characters of text`,
    ...pagesFound([{ page: { url: url.href } }]),
  }
}
