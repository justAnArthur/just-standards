import type { Page } from 'playwright-core'
import { type Context, get, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import type { DomCssRule, DomDocument } from 'just-standards/sdk/dom'
import { tail } from 'just-standards/sdk/site'

declare const document: DomDocument
/** CSSRule.FONT_FACE_RULE */
const FONT_FACE_RULE = 5

/** A loaded face, with its `font-display`. */
export interface Face {
  family: string
  display: string
  weight: string
  style: string
}

/**
 * The font faces the page downloaded, each with its `font-display` (`auto` when the `@font-face` rule names none). A
 * family whose `@font-face` rules only name `local()` fonts (next/font's `… Fallback` faces, metric overrides of Arial)
 * downloads nothing, so how it displays while loading doesn't matter; stylesheets from other origins can't be read and
 * their faces count.
 */
export const probe = (page: Page) =>
  page.evaluate(
    ([rule]) => {
      const unquote = (family: string) => family.trim().replace(/^["']|["']$/g, '')
      const downloads = new Map<string, boolean>()
      for (const sheet of [...document.styleSheets]) {
        let rules: DomCssRule[]
        try {
          rules = [...sheet.cssRules]
        } catch {
          continue // another origin's stylesheet
        }
        for (const entry of rules) {
          if (entry.type !== rule || !entry.style) continue
          const family = unquote(entry.style.getPropertyValue('font-family'))
          const remote = /url\(/.test(entry.style.getPropertyValue('src'))
          downloads.set(family, (downloads.get(family) ?? false) || remote)
        }
      }
      return [...document.fonts]
        .filter(face => face.status === 'loaded' && downloads.get(unquote(face.family)) !== false)
        .map(face => ({ family: unquote(face.family), display: face.display, weight: face.weight, style: face.style }))
    },
    [FONT_FACE_RULE] as const,
  ) as Promise<Face[]>

/** Text shows in a fallback font at once (`swap`) or after at most 100 ms (`fallback`, `optional`); `auto` and `block` hide it up to 3 s. */
const SHOWS_TEXT = new Set(['swap', 'fallback', 'optional'])
const SHOWN = 4

/** A font file's format by its first bytes. */
export function fontFormat(bytes: Uint8Array) {
  const head = String.fromCharCode(...bytes.slice(0, 4))
  if (head === 'wOF2') return 'woff2'
  if (head === 'wOFF') return 'woff'
  if (head === 'OTTO') return 'otf'
  if (head === '\0\x01\0\0' || head === 'true') return 'ttf'
  return undefined
}

/** A font file's format by its first bytes, or why it couldn't be read: an unread file is never taken for a WOFF2. */
async function formatOf(url: string): Promise<{ format: string } | { unread: string }> {
  const name = tail(pathOf(url))
  try {
    const response = await get(url)
    const turnedAway = challenged(response)
    if (turnedAway || !response.ok) {
      await response.body?.cancel()
      return { unread: `${name} (${turnedAway ?? `answered ${response.status}`})` }
    }
    const reader = response.body?.getReader()
    const first = reader ? (await reader.read()).value : undefined
    await reader?.cancel()
    const format = first && fontFormat(first)
    return format ? { format } : { unread: `${name} (not a font format we know by its first bytes)` }
  } catch (error) {
    return { unread: `${name} (did not respond: ${(error as Error).message})` }
  }
}

/**
 * The web fonts the page loads keep its text visible while they load (`font-display: swap`, `fallback` or `optional`)
 * and are WOFF2, the smallest format.
 */
export default async function webFonts(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const [visit] = visits
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const faces = (visit.probe ?? []) as Face[]
  const files = [...new Set(visit.requests.filter(request => request.type === 'font' && request.status === 200).map(request => request.url))]
  if (faces.length === 0 && files.length === 0) return { state: 'na', evidence: `${pathOf(visit.final)} loads no web fonts` }

  const hidden = [...new Set(faces.filter(face => !SHOWS_TEXT.has(face.display)).map(face => `${face.family} (${face.display})`))]
  const formats = await Promise.all(files.map(async url => ({ url, read: await formatOf(url) })))
  const heavy = formats.flatMap(({ url, read }) => ('format' in read && read.format !== 'woff2' ? [`${tail(pathOf(url))} (${read.format})`] : []))
  const unread = formats.flatMap(({ read }) => ('unread' in read ? [read.unread] : []))
  const problems = [
    ...(hidden.length
      ? [
          `text hidden while ${hidden.length === 1 ? 'a font loads' : 'fonts load'}, no font-display swap, fallback or optional: ${hidden.slice(0, SHOWN).join(', ')}`,
        ]
      : []),
    ...(heavy.length ? [`not WOFF2: ${heavy.slice(0, SHOWN).join(', ')}`] : []),
  ]
  if (problems.length) return { state: 'fail', evidence: `${pathOf(visit.final)}: ${problems.join('; ')}` }
  if (unread.length)
    return {
      state: 'error',
      evidence: `${pathOf(visit.final)}: ${unread.length} of ${files.length} font file${files.length === 1 ? '' : 's'} could not be read again to know ${files.length === 1 ? 'its' : 'their'} format: ${unread.slice(0, SHOWN).join(', ')}`,
    }
  const families = [...new Set(faces.map(face => face.family))]
  return {
    state: 'pass',
    evidence: `${pathOf(visit.final)}: ${faces.length} font face${faces.length === 1 ? '' : 's'} (${families.slice(0, SHOWN).join(', ')}) in ${files.length} file${files.length === 1 ? '' : 's'}, all WOFF2 and showing text while they load`,
  }
}
