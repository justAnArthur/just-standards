import type { Context } from 'just-standards/sdk'
import { closing } from 'just-standards/sdk/next'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const kebab = (slug: string) => slug.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const IMAGE_FILE = /\.(png|jpe?g|webp|avif|svg|gif)$/i

/** The `{…}` that encloses `at`, by brace depth: the object a `slug:` key is in. */
function enclosing(code: string, at: number) {
  let depth = 0
  for (let i = at; i >= 0; i--) {
    if (code[i] === '}') depth++
    else if (code[i] === '{' && depth-- === 0) return code.slice(i, (closing(code, i) ?? code.length - 1) + 1)
  }
  return undefined
}

/**
 * Every block an editor can add shows a picture in the block picker: `imageURL` on the Block, pointing at a file the
 * site serves. A block's slugs are read from the generated payload-types.ts (each `blockType`), and only blocks this
 * repo defines are judged: a toolkit's blocks carry the toolkit's pictures.
 */
export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const code = await Promise.all(codeOf(app).map(async path => ({ path, text: withoutComments((await co.read(path)) ?? '') })))
    const types = app.files.find(path => /(^|\/)payload-types\.ts$/.test(path))
    const usesBlocks = code.some(({ text }) => /\btype\s*:\s*['"]blocks['"]/.test(text))
    if (!types)
      return usesBlocks
        ? { fail: "the config has blocks fields, but payload-types.ts isn't committed, so its blocks can't be listed: run payload generate:types" }
        : { pass: 'no blocks' }
    const slugs = [...new Set([...((await co.read(types)) ?? '').matchAll(/\bblockType\s*:\s*'([^']+)'/g)].map(match => match[1]!))]
    // defined here: its slug is a string in this repo's code, not only in the toolkit's
    const own = slugs.filter(slug => code.some(({ text }) => new RegExp(`(['"\`])${escape(slug)}\\1`).test(text)))
    if (own.length === 0) return { pass: slugs.length ? `the ${slugs.length} blocks come from a toolkit` : 'no blocks' }

    const prefix = app.root ? `${app.root}/` : ''
    const served = (url: string) => /^https:\/\//.test(url) || (url.startsWith('/') && IMAGE_FILE.test(url) && co.files.includes(`${prefix}public${url}`))
    // `imageURL: \`/blocks/${slug}.png\`` in a block factory: every slug the factory makes gets its file
    const templates = code.flatMap(({ text }) => [...text.matchAll(/\bimageURL\s*:\s*`([^`]*\$\{[^}]+\}[^`]*)`/g)].map(match => match[1]!))
    const fromTemplate = (slug: string) => templates.flatMap(template => [slug, kebab(slug)].map(name => template.replace(/\$\{[^}]+\}/g, name))).find(served)

    const missing: string[] = []
    const broken: string[] = []
    /** each block's picture, to catch one placeholder shown for every block */
    const pictures = new Map<string, string>()
    for (const slug of own) {
      const templated = fromTemplate(slug)
      if (templated) pictures.set(slug, templated)
      let found = Boolean(templated)
      for (const { path, text } of code) {
        if (found) break
        for (const match of text.matchAll(new RegExp(`\\bslug\\s*:\\s*(['"\`])${escape(slug)}\\1`, 'g'))) {
          const object = enclosing(text, match.index)
          const url = object?.match(/\bimageURL\s*:\s*(['"`])([^'"`]*)\1/)?.[2]
          const named = object?.match(/\bimageURL\s*:\s*([A-Za-z_$][\w$.]*)/)?.[1]
          if (url !== undefined) {
            if (served(url)) {
              found = true
              pictures.set(slug, url)
            } else broken.push(`${slug} (${path}: ${url || 'empty'})`)
          } else if (named && named !== 'undefined') {
            // an imported picture: `import hero from './hero.png'`, `imageURL: hero.src`
            const local = named.split('.')[0]!
            if (new RegExp(`import\\s+${escape(local)}\\s+from\\s+['"][^'"]+\\.(png|jpe?g|webp|avif|svg|gif)['"]`).test(text)) found = true
          }
          if (found) break
        }
      }
      if (!found && !broken.some(entry => entry.startsWith(`${slug} `))) missing.push(slug)
    }
    const byPicture = new Map<string, string[]>()
    for (const [slug, url] of pictures) byPicture.set(url, [...(byPicture.get(url) ?? []), slug])
    const shared = [...byPicture].filter(([, many]) => many.length > 1).map(([url, many]) => `${many.join(', ')} all show ${url}`)
    const problems = [
      ...(shared.length ? [`blocks share one picture, so the picker can't tell them apart: ${shared.join('; ')}`] : []),
      ...(missing.length ? [`${missing.length} of ${own.length} blocks have no picture in the block picker (imageURL): ${missing.join(', ')}`] : []),
      ...(broken.length ? [`imageURL points at no file under public/: ${broken.join(', ')}`] : []),
    ]
    if (problems.length) return { fail: problems.join('; ') }
    return { pass: `all ${own.length} blocks show a picture in the block picker` }
  })
