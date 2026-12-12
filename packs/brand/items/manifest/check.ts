import { type Context, get, type Outcome, select } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { imageSize, sniff } from 'just-standards/sdk/image'
import { homePage } from 'just-standards/sdk/site'

interface Icon {
  src?: string
  sizes?: string
  type?: string
  purpose?: string
}

interface Manifest {
  name?: string
  short_name?: string
  start_url?: string
  theme_color?: string
  background_color?: string
  icons?: Icon[]
}

const SIZES = [192, 512]

/** The icon for a size: listed at exactly that size, or an SVG listed as `any`. */
const iconFor = (icons: Icon[], size: number) =>
  icons.find(icon => icon.purpose !== 'maskable' && (icon.sizes ?? '').split(/\s+/).includes(`${size}x${size}`)) ??
  icons.find(icon => (icon.sizes ?? '').split(/\s+/).includes(`${size}x${size}`)) ??
  icons.find(icon => icon.sizes === 'any' && /svg/.test(icon.type ?? icon.src ?? ''))

/** The CSS named colours (CSS Color 4, 6.1): `"white"` is as much a colour as `#ffffff`. */
const NAMED = new Set(
  [
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown',
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan',
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred',
    'darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink',
    'deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold',
    'goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush',
    'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey',
    'lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow',
    'lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen',
    'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin',
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise',
    'palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue',
    'saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow',
    'springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen',
  ]
    .join(' ')
    .split(' '),
)

/** A colour a browser paints: `#rgb(a)`, `#rrggbb(aa)`, a colour function or a CSS named colour. `transparent` and `currentcolor` are no theme. */
const CODE = /^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]+\))$/i
const COLOUR = { test: (value: string) => CODE.test(value) || NAMED.has(value.trim().toLowerCase()) }

/** A colour written one way for comparing: lower case, no spaces, `#abc` as `#aabbcc`. */
export function colourKey(colour: string) {
  const text = colour.trim().toLowerCase().replace(/\s+/g, '')
  const short = text.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/)
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : text
}

/** What a manifest lacks, before its icons are fetched. */
export function manifestProblems(manifest: Manifest): string[] {
  const problems: string[] = []
  if (!manifest.name?.trim() && !manifest.short_name?.trim()) problems.push('no name or short_name')
  if (!manifest.start_url?.trim()) problems.push('no start_url')
  for (const key of ['theme_color', 'background_color'] as const) {
    const value = manifest[key]?.trim()
    if (!value) problems.push(`no ${key}`)
    else if (!COLOUR.test(value)) problems.push(`${key} "${value}" is not a colour`)
  }
  const icons = Array.isArray(manifest.icons) ? manifest.icons : []
  for (const size of SIZES) if (!iconFor(icons, size)) problems.push(`no ${size}×${size} icon`)
  return problems
}

/** What's wrong with the theme-color tags against the manifest: missing, not a colour, or another colour than the manifest's. */
export function themeProblems(tags: { content?: string; media?: string }[], manifestColour: string | undefined): string[] {
  const light = tags.filter(tag => !/dark/i.test(tag.media ?? ''))
  if (tags.length === 0) return ['the home page has no <meta name="theme-color">']
  const problems: string[] = []
  for (const tag of tags) {
    const value = tag.content?.trim() ?? ''
    if (!COLOUR.test(value)) problems.push(`<meta name="theme-color"> "${value}" is not a colour`)
  }
  const theme = manifestColour?.trim()
  // a named colour and a code can't be compared without a table of values: only like is compared with like
  const comparable = (value: string) => theme !== undefined && CODE.test(value.trim()) === CODE.test(theme)
  if (
    problems.length === 0 &&
    theme &&
    COLOUR.test(theme) &&
    light.some(tag => comparable(tag.content ?? '')) &&
    !light.some(tag => colourKey(tag.content ?? '') === colourKey(theme))
  )
    problems.push(`<meta name="theme-color"> ${light.map(tag => tag.content).join(', ')} is not the manifest's theme_color ${theme}`)
  return problems
}

/** What's wrong with an icon's bytes for its size: not an image, or not as large as the manifest says. */
export function iconProblem(bytes: Uint8Array, size: number): string | undefined {
  const format = sniff(bytes)
  if (format === 'svg')
    return /<(path|rect|circle|ellipse|polygon|polyline|line|text|image|use)\b/i.test(new TextDecoder().decode(bytes))
      ? undefined
      : 'is an SVG that draws nothing'
  if (format !== 'png' && format !== 'webp' && format !== 'jpeg' && format !== 'gif')
    return `is ${format === 'empty' ? 'empty' : `${format} bytes`}, not a PNG or WebP`
  const decoded = imageSize(bytes)
  if (!decoded) return `is a ${format} whose size can't be read`
  if (decoded.width < size || decoded.height < size) return `is ${decoded.width}×${decoded.height}, not ${size}×${size}`
  if (decoded.width !== decoded.height) return `is ${decoded.width}×${decoded.height}, not square`
}

/**
 * The home page links a web app manifest with a name, start_url, theme and background colours, and 192 and 512 px icons
 * whose decoded pixels are that size; the page's theme-color is a colour code and the manifest's theme_color.
 */
export default async function manifest({ asset }: Context): Promise<Outcome> {
  const page = await homePage({ asset })
  if (!(page instanceof Response)) return page
  const home = page.url || asset.url
  const html = await page.text()
  const link = (await select(html, 'link[rel~="manifest"]'))[0]?.attrs.href
  if (!link) return { state: 'fail', evidence: 'the home page has no <link rel="manifest">' }

  const url = new URL(link, home).href
  let parsed: Manifest
  try {
    const response = await get(url)
    const blocked = challenged(response)
    if (blocked) return { state: 'error', evidence: blocked }
    if (response.status !== 200) return { state: 'fail', evidence: `the manifest ${url} answered ${response.status}` }
    parsed = (await response.json()) as Manifest
  } catch (error) {
    return { state: 'fail', evidence: `the manifest ${url} is not JSON (${(error as Error).message})` }
  }
  const problems = manifestProblems(parsed)
  const icons = Array.isArray(parsed.icons) ? parsed.icons : []
  for (const size of SIZES) {
    const icon = iconFor(icons, size)
    if (!icon?.src) continue
    const src = new URL(icon.src, url).href
    try {
      const response = await get(src)
      if (response.status !== 200) {
        await response.body?.cancel()
        problems.push(`the ${size}×${size} icon ${src} answered ${response.status}`)
        continue
      }
      const problem = iconProblem(new Uint8Array(await response.arrayBuffer()), icon.sizes === 'any' ? 0 : size)
      if (problem) problems.push(`the ${size}×${size} icon ${src} ${problem}`)
    } catch (error) {
      problems.push(`the ${size}×${size} icon ${src} did not respond (${(error as Error).message})`)
    }
  }
  const tags = (await select(html, 'meta[name="theme-color" i]')).map(tag => ({ content: tag.attrs.content, media: tag.attrs.media }))
  problems.push(...themeProblems(tags, parsed.theme_color))
  if (problems.length > 0) return { state: 'fail', evidence: `the manifest ${url}: ${[...new Set(problems)].join(', ')}` }
  return {
    state: 'pass',
    evidence: `${url}: "${parsed.name ?? parsed.short_name}", start_url ${parsed.start_url}, theme ${parsed.theme_color} (and the page's theme-color), 192 and 512 px icons decoded at size`,
  }
}
