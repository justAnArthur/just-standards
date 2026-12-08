import type { Context } from 'just-standards/sdk'
import { lineAt, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** A raw `<img>` in JSX, or one made without JSX: `createElement('img'…)`, `jsx('img'…)`. */
const IMG = /<img(\s|>|\/|$)|\b(?:createElement|jsxs?|jsxDEV|h)\(\s*['"]img['"]/g
/** The linters' own escape hatches, on the line or the two above, with the reason after `--` (eslint) or `:` (biome). */
const ALLOWED = /@next\/next\/no-img-element\s+--\s*\S|biome-ignore\s+lint\/performance\/noImgElement\s*:\s*\S/
/** The same marker without a reason, or switched off for a whole file: a blanket pass, not a decision about one image. */
const BLANKET = /eslint-disable(?!-next-line|-line)[^\n]*@next\/next\/no-img-element|['"]@next\/next\/no-img-element['"]\s*:\s*['"]?(off|0)/
/** Files where `<img>` is the only option: generated images (`next/og`) and emails. */
const GENERATED = /(^|\/)(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|jsx|js)$|(^|\/)emails?\//
const RENDERS_ELSEWHERE = /from\s+['"](next\/og|@vercel\/og|@react-email\/[\w-]+|react-email)['"]/

/** next/image's own helper for art direction: `getImageProps()` gives the props of an optimized `<img>` in a `<picture>`. */
const IMAGE_PROPS = /import\s*\{[^}]*\bgetImageProps\b[^}]*\}\s*from\s*['"]next\/image['"]/

/**
 * The names that hold a `getImageProps()` result's `props` in this file: `const { props: hero } = getImageProps(…)` and
 * `const { props } = …` give `hero` and `props`; `const hero = getImageProps(…)` gives `hero.props`.
 */
export function imagePropsNames(code: string): Set<string> {
  const names = new Set<string>()
  if (!IMAGE_PROPS.test(code)) return names
  for (const [, pattern, name] of code.matchAll(/(?:const|let|var)\s+(?:\{([^{}=]*)\}|(\w+))\s*=\s*getImageProps\s*\(/g)) {
    if (name) names.add(`${name}.props`)
    const bound = pattern?.match(/(?:^|,)\s*props\s*(?::\s*(\w+))?\s*(?:,|$)/)
    if (bound) names.add(bound[1] ?? 'props')
  }
  return names
}

/** Whether the `<img>` at `at` takes its attributes from a `getImageProps()` result: `<img {...hero} />`, `<img {...img.props} />`. */
function spreadsImageProps(code: string, at: number, names: Set<string>) {
  if (!names.size) return false
  const tag = code.slice(at, code.indexOf('>', at) + 1 || undefined)
  return [...tag.matchAll(/\{\s*\.\.\.\s*([\w.]+)\s*\}/g)].some(([, spread]) => names.has(spread!))
}

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const hits: string[] = []
    const files = source(app.files).filter(path => !GENERATED.test(path))
    for (const path of files) {
      const text = (await co.read(path)) ?? ''
      if (RENDERS_ELSEWHERE.test(text)) continue
      // markers live in comments, so read them in the text; the <img>s in the code without comments
      const lines = text.split('\n')
      const code = withoutComments(text)
      const imageProps = imagePropsNames(code)
      for (const match of code.matchAll(IMG)) {
        const line = lineAt(text, match.index)
        if (lines.slice(Math.max(0, line - 3), line).some(near => ALLOWED.test(near))) continue
        // the documented art direction: a <picture> whose <img> next/image's getImageProps() made, optimized all the same
        if (spreadsImageProps(code, match.index, imageProps)) continue
        hits.push(`${path}:${line}`)
      }
    }
    for (const path of app.files.filter(path => /(^|\/)(eslint\.config\.\w+|\.eslintrc(\.\w+)?)$/.test(path) || /\.(tsx|jsx|js)$/.test(path))) {
      const text = (await co.read(path)) ?? ''
      const at = text.search(BLANKET)
      if (at >= 0) hits.push(`${path}:${lineAt(text, at)} (no-img-element turned off for more than one image)`)
    }
    if (hits.length > 0) return { fail: `raw <img> instead of next/image: ${listed(hits)}` }
    return { pass: `no raw <img> in ${files.length} components` }
  })
