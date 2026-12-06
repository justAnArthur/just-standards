import { type Checkout, functionSpan, lineAt, lines, type NextApp, source, withoutComments } from 'just-standards/sdk/next'

/** The route segment config cacheComponents removes (`preferredRegion` is only deprecated, `maxDuration` stays). */
const NAMES = 'dynamic|dynamicParams|revalidate|fetchCache|runtime'
const SEGMENT = new RegExp(`^\\s*export\\s+(?:const|let|var)\\s+(${NAMES})\\b`)
/** The same names exported from a list, under their own name or another's: `export { dynamic }`, `export { x as revalidate } from './config'`. */
const LISTED = new RegExp(`\\bexport\\s*\\{([^}]*)\\}`, 'g')
const EXPORTED_AS = new RegExp(`(?:^|,)\\s*(?:\\w+\\s+as\\s+)?(${NAMES})\\s*(?:,|$)`)
const STATIC_PARAMS = /\bgenerateStaticParams\b/g

/** `generateStaticParams` returning `[]`: with cacheComponents it must return at least one param. */
function emptyStaticParams(code: string) {
  const hits: number[] = []
  for (const match of code.matchAll(STATIC_PARAMS)) {
    const span = functionSpan(code, match.index)
    if (!span) continue
    const body = code
      .split('\n')
      .slice(span[0] - 1, span[1])
      .join('\n')
    const empty = body.match(/return\s*\[\s*\]|=>\s*\[\s*\]/)
    if (empty?.index !== undefined) hits.push(span[0] + lineAt(body, empty.index) - 1)
  }
  return hits
}

/** Segment config exported through an export list, which a line-start regex misses. */
function listedExports(code: string) {
  const hits: number[] = []
  for (const match of code.matchAll(LISTED)) if (EXPORTED_AS.test((match[1] as string).replace(/\s+/g, ' '))) hits.push(lineAt(code, match.index))
  return hits
}

/** Route segment config in `app/` and an empty `generateStaticParams`: both fail `next build` under cacheComponents. */
export async function segmentHits(app: NextApp, co: Checkout) {
  const hits: string[] = []
  for (const path of source(app.appFiles, /\.(ts|tsx|js|jsx|mjs)$/)) {
    const text = (await co.read(path)) ?? ''
    const code = withoutComments(text)
    for (const line of [...lines(text, SEGMENT), ...listedExports(code)].sort((a, b) => a - b)) hits.push(`${path}:${line} (route segment config)`)
    for (const line of emptyStaticParams(code)) hits.push(`${path}:${line} (generateStaticParams returns [])`)
  }
  return hits
}
