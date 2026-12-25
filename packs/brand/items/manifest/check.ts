import { type Context, get, type Outcome, select } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal } from 'just-standards/sdk/firewall'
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

/** The CSS named colours and their sRGB values (CSS Color 4, 6.1): `"white"` is as much a colour as `#ffffff`, and the same one. */
const NAMED = new Map(
  [
    'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4',
    'black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887',
    'cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc',
    'crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9',
    'darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00',
    'darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b',
    'darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493',
    'deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0',
    'forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080',
    'green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082',
    'ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd',
    'lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3',
    'lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa',
    'lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0',
    'lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa',
    'mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee',
    'mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa',
    'mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23',
    'orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee',
    'palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6',
    'purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513',
    'salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb',
    'slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c',
    'teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff',
    'whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32',
  ]
    .join(' ')
    .split(' ')
    .map(entry => entry.split(':') as [string, string]),
)

/** A colour a browser paints: `#rgb(a)`, `#rrggbb(aa)`, a colour function or a CSS named colour. `transparent` and `currentcolor` are no theme. */
const CODE = /^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]+\))$/i
const COLOUR = { test: (value: string) => CODE.test(value.trim()) || NAMED.has(value.trim().toLowerCase()) }

/**
 * A colour written one way for comparing: lower case, no spaces; a named colour, `#abc`, an opaque `#abcf`/`#aabbccff` and
 * `rgb()` in whole numbers all as `#aabbcc`. Other colour functions stay as written.
 */
export function colourKey(colour: string) {
  const text = colour.trim().toLowerCase().replace(/\s+/g, '')
  const named = NAMED.get(text)
  if (named) return `#${named}`
  const short = text.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])(f)?$/)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  const long = text.match(/^#([0-9a-f]{6})(ff)?$/)
  if (long) return `#${long[1]}`
  const rgb = text.match(/^rgba?\((\d{1,3}),(\d{1,3}),(\d{1,3})(,(1|1\.0+|100%))?\)$/)
  if (rgb && rgb.slice(1, 4).every(n => Number(n) <= 255))
    return `#${rgb
      .slice(1, 4)
      .map(n => Number(n).toString(16).padStart(2, '0'))
      .join('')}`
  return text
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
  // a name, a hex code and rgb() compare as #rrggbb; another colour function (hsl(), oklch()) only with one written the same way
  const hex = (value: string) => /^#[0-9a-f]{6}$/.test(colourKey(value))
  const comparable = (value: string) => theme !== undefined && hex(value) === hex(theme)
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
    const blocked = refusal(response)
    if (blocked) return { state: 'error', reason: 'refused', evidence: `${url}: ${blocked}` }
    if (response.status !== 200) return { state: 'fail', evidence: `the manifest ${url} answered ${response.status}` }
    parsed = (await response.json()) as Manifest
  } catch (error) {
    return { state: 'fail', evidence: `the manifest ${url} is not JSON (${(error as Error).message})` }
  }
  const problems = manifestProblems(parsed)
  const icons = Array.isArray(parsed.icons) ? parsed.icons : []
  const unread: string[] = []
  for (const size of SIZES) {
    const icon = iconFor(icons, size)
    if (!icon?.src) continue
    const src = new URL(icon.src, url).href
    try {
      const response = await get(src)
      const turnedAway = refusal(response)
      if (turnedAway) {
        await response.body?.cancel()
        unread.push(`${src}: ${turnedAway}`)
        continue
      }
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
  if (unread.length) return unlessUnread({ state: 'pass', evidence: url }, unread, 'missing')
  return {
    state: 'pass',
    evidence: `${url}: "${parsed.name ?? parsed.short_name}", start_url ${parsed.start_url}, theme ${parsed.theme_color} (and the page's theme-color), 192 and 512 px icons decoded at size`,
  }
}
