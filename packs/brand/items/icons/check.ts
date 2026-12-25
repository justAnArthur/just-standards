import { type Context, get, type Outcome, select } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { imageSize, sniff } from 'just-standards/sdk/image'
import { homePage } from 'just-standards/sdk/site'

/** Smaller than this, an "icon" is a placeholder pixel or an empty file, not a mark. */
const MIN_BYTES = 100
/** The touch icon a phone puts on its home screen: Apple's size for current iPhones. */
const TOUCH = 180

type Fetched = { bytes: Uint8Array } | { problem: string } | { error: string; reason?: 'refused' }

/** An icon's bytes, what's wrong with its answer, or the error when it wasn't read: no answer, or its host's firewall instead. */
async function fetchIcon(url: string): Promise<Fetched> {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { error: `${url} did not respond (${(error as Error).message})` }
  }
  const blocked = refusal(response)
  if (blocked) {
    await response.body?.cancel()
    return { error: `${url}: ${blocked}`, reason: 'refused' as const }
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return { problem: `${url} answered ${response.status}` }
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()) }
}

/** What's wrong with a favicon's bytes: not an image, or too small to be one. */
export function faviconProblem(bytes: Uint8Array): string | undefined {
  const format = sniff(bytes)
  if (!['svg', 'png', 'ico', 'webp', 'jpeg', 'gif'].includes(format)) return `is ${format} by its bytes, not an image`
  if (bytes.length < MIN_BYTES) return `is ${bytes.length} bytes, under ${MIN_BYTES}`
}

/** What's wrong with a touch icon's bytes: not an image a phone decodes, or under 180×180. */
export function touchProblem(bytes: Uint8Array): string | undefined {
  const format = sniff(bytes)
  if (!['png', 'webp', 'jpeg', 'gif'].includes(format)) return `is ${format} by its bytes, not a PNG`
  const decoded = imageSize(bytes)
  if (!decoded) return `is a ${format} whose size can't be read`
  if (decoded.width < TOUCH || decoded.height < TOUCH) return `is ${decoded.width}×${decoded.height}, under ${TOUCH}×${TOUCH}`
}

/**
 * The home page links favicons that are images, and a touch icon of at least 180×180: the one its
 * `<link rel="apple-touch-icon">` names, or without one, `/apple-touch-icon.png` at the site's root, where Safari looks.
 */
export default async function icons({ asset }: Context): Promise<Outcome> {
  const page = await homePage({ asset })
  if (!(page instanceof Response)) return page
  const home = page.url || asset.url!
  const html = await page.text()
  const problems: string[] = []
  const errors: string[] = []
  let refused = false
  const read = async (url: string, judge: (bytes: Uint8Array) => string | undefined) => {
    const got = await fetchIcon(url)
    if ('error' in got) {
      errors.push(got.error)
      refused ||= got.reason === 'refused'
    } else if ('problem' in got) problems.push(got.problem)
    else {
      const problem = judge(got.bytes)
      if (problem) problems.push(`${url} ${problem}`)
    }
  }

  const favicons = (await select(html, 'link[rel~="icon" i]')).flatMap(link => (link.attrs.href ? [new URL(link.attrs.href, home).href] : []))
  if (favicons.length === 0) problems.push('the home page has no <link rel="icon">')
  for (const url of new Set(favicons)) await read(url, faviconProblem)

  const linked = (await select(html, 'link[rel~="apple-touch-icon" i]')).flatMap(link => (link.attrs.href ? [new URL(link.attrs.href, home).href] : []))
  const touch = linked.length ? [...new Set(linked)] : [new URL('/apple-touch-icon.png', home).href]
  const before = problems.length
  for (const url of touch) await read(url, touchProblem)
  if (!linked.length && problems.length > before) problems.push('(no <link rel="apple-touch-icon">, so the root icon Safari looks for was read)')

  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  if (errors.length) return { state: 'error', ...(refused ? { reason: 'refused' as const } : {}), evidence: errors.join('; ') }
  return {
    state: 'pass',
    evidence: `${favicons.length === 1 ? 'the favicon is an image' : `${favicons.length} favicons are images`}; the touch icon ${touch.join(', ')}${linked.length ? '' : ' (at the root, no link)'} decodes at ${TOUCH}×${TOUCH} or more`,
  }
}
