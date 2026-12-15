import type { Context } from 'just-standards/sdk'
import { imageSize, sniff } from 'just-standards/sdk/image'
import { closing } from 'just-standards/sdk/next'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const kebab = (slug: string) => slug.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const PICTURE = new Set(['png', 'jpeg', 'webp', 'avif', 'gif', 'svg'])
/** Narrower than this is an icon or a pixel, not a picture of the block. */
const MIN_WIDTH = 160

/** The `{…}` that encloses `at`, by brace depth, and where it starts: the object a `slug:` key is in. */
function enclosing(code: string, at: number) {
  let depth = 0
  for (let i = at; i >= 0; i--) {
    if (code[i] === '}') depth++
    else if (code[i] === '{' && depth-- === 0) {
      const end = closing(code, i)
      return { start: i, object: code.slice(i, end === -1 ? code.length : end + 1) }
    }
  }
  return undefined
}

/** An object's own keys: everything nested deeper than its first level blanked out (a nested block's imageURL). */
function topLevel(object: string) {
  let depth = 0
  let out = ''
  for (const char of object) {
    if ('{[('.includes(char)) depth++
    out += depth <= 1 ? char : ' '
    if ('}])'.includes(char)) depth--
  }
  return out
}

/** What a config is, when the code says so: a block, or a collection or global, which may have a block's slug. */
type Kind = 'block' | 'collection' | undefined
const kindOfType = (type: string): Kind => (/\bBlock\b/.test(type) ? 'block' : /\b(Collection|Global)Config\b/.test(type) ? 'collection' : undefined)
const kindOfName = (name: string): Kind => (/blocks?$/i.test(name) ? 'block' : /(collection|global)s?(config)?$/i.test(name) ? 'collection' : undefined)
/** Keys a collection or a global has and a block never does. */
const COLLECTION_KEYS = /\b(access|auth|defaultPopulate|defaultSort|endpoints|hooks|lockDocuments|timestamps|trash|upload|versions)\s*:/

/**
 * What the object at `start` is: by its type (`const x: Block = {…}`, `{…} satisfies Block`), the list it is in
 * (`blocks: [{…}]`, `const all: Block[] = [{…}]`), the function it is passed to (`defineCollection({…})`), or its keys.
 */
function kindOf(text: string, start: number, object: string): Kind {
  const after = text.slice(start + object.length, start + object.length + 200).match(/^[\s)\]]*(?:satisfies|as)\s+([^=;{}()\n]+)/)?.[1]
  let kind = after ? kindOfType(after) : undefined
  for (let at = start; !kind && at > 0;) {
    const before = text.slice(Math.max(0, at - 300), at).trimEnd()
    const type = before.match(/:\s*([^:=;{}()]+)=$/)?.[1]
    const name = before.match(/([\w$]+)\s*(?::|(?:<[^()]*>)?\()$/)?.[1]
    kind = (type && kindOfType(type)) || (name && kindOfName(name)) || undefined
    // out to the list or the call it is in, never past an object: that is another config
    for (let depth = 0; --at >= 0;) {
      if ('}])'.includes(text[at]!)) depth++
      else if ('{[('.includes(text[at]!) && depth-- === 0) break
    }
    if (text[at] === '{' || /[;=]\s*$/.test(before)) break
  }
  if (kind) return kind
  const admin = valueOf(object, 'admin')
  return COLLECTION_KEYS.test(topLevel(object)) || (admin && /\b(useAsTitle|defaultColumns)\s*:/.test(topLevel(admin))) ? 'collection' : undefined
}

/**
 * A function's return type and body, from the `)` closing its parameters: a `{…}` body, or an arrow's expression.
 * A `{` in the type (`: { slug: string } {`, `: Block & { … } =>`) is the type's. Undefined when no function follows.
 */
function bodyOf(text: string, params: number) {
  if (!/^\s*(:|=>|\{)/.test(text.slice(params + 1, params + 200))) return undefined
  let body = -1
  let angles = 0
  for (let i = params + 1; i < text.length && body < 0; i++) {
    const char = text[i]!
    if (char === '=' && text[i + 1] === '>') {
      if (angles === 0) body = i + 2
      i++
    } else if (char === '<') angles++
    else if (char === '>') angles--
    else if ('{(['.includes(char)) {
      const type = text.slice(params + 1, i).trimEnd()
      if (char === '{' && angles === 0 && !/[:|&]$/.test(type)) body = i
      else if ((i = closing(text, i)) < 0) return undefined
    } else if (angles === 0 && char === ';') return undefined
  }
  if (body < 0) return undefined
  const type = text.slice(params + 1, body).replace(/=>$/, '')
  const start = body + text.slice(body).search(/\S|$/)
  if (text[start] === '{') {
    const end = closing(text, start)
    return end < 0 ? undefined : { type, start, end: end + 1 }
  }
  // an expression: to the `;`, the `,`, the closing bracket or the line that ends it
  let end = start
  for (; end < text.length; end++) {
    const char = text[end]!
    if (';,)]}'.includes(char)) break
    if (char === '\n' && !/(=>|[?:&|+])\s*$/.test(text.slice(start, end)) && !/^\s*[.?:&|+]/.test(text.slice(end))) break
    if ('{(['.includes(char)) {
      const close = closing(text, end)
      if (close < 0) return undefined
      end = close
    }
  }
  return { type, start, end }
}

/** The value of `key:` among an object's own keys: an object, a call or a word, whole. */
function valueOf(object: string, key: string) {
  const at = topLevel(object).search(new RegExp(`\\b${key}\\s*:`))
  if (at < 0) return undefined
  const start = object.indexOf(':', at) + 1
  const rest = object.slice(start)
  const lead = rest.length - rest.trimStart().length
  const open = rest.slice(lead).search(/[{(]/)
  const head = rest.slice(lead).match(/^[\w$.]*\s*/)?.[0].length ?? 0
  if (open === head && open >= 0) {
    const end = closing(object, start + lead + open)
    return end < 0 ? undefined : object.slice(start + lead, end + 1)
  }
  return rest
    .slice(lead)
    .match(/^[^,}\n]*/)?.[0]
    .trim()
}

/**
 * The picture Payload 3 shows in the block picker: `admin.images.thumbnail` (a URL, or `{ url, alt }`), written in the
 * block or set by a helper the block calls (`admin: blockAdmin({ picture })`, a function whose result sets
 * `images: { thumbnail }`). A URL string is returned to be judged like an `imageURL`; a picture built in code (a data
 * URI a helper makes) is returned as the code that makes it, its identity.
 */
function thumbnailOf(object: string, helpers: Map<string, string>): { url: string } | { built: string } | undefined {
  const admin = valueOf(object, 'admin')
  if (!admin) return undefined
  const literal = (thumbnail: string) => {
    const url =
      thumbnail.match(/^(['"`])([^'"`$]*)\1$/)?.[2] ?? (thumbnail.startsWith('{') ? valueOf(thumbnail, 'url')?.match(/^(['"`])([^'"`$]*)\1$/)?.[2] : undefined)
    return url === undefined ? { built: thumbnail } : { url }
  }
  if (admin.startsWith('{')) {
    const images = valueOf(admin, 'images')
    const thumbnail = images?.startsWith('{') ? valueOf(images, 'thumbnail') : undefined
    return thumbnail ? literal(thumbnail) : undefined
  }
  const call = admin.match(/^([A-Za-z_$][\w$]*)\s*\(/)
  const body = call ? helpers.get(call[1]!) : undefined
  if (!body || !/\bimages\s*:\s*\{[^}]*\bthumbnail\b/.test(body)) return undefined
  // the argument the helper draws from (`picture:`), else the whole call: what tells one block's picture from another's
  const args = admin.slice(admin.indexOf('(') + 1, -1).trim()
  const picture = args.startsWith('{') ? (valueOf(args, 'picture') ?? valueOf(args, 'thumbnail') ?? valueOf(args, 'image')) : undefined
  return { built: picture ?? args }
}

/** An SVG's width: its `width` attribute, else its viewBox's. */
function svgWidth(bytes: Uint8Array) {
  const head = new TextDecoder().decode(bytes.subarray(0, 4096)).match(/<svg\b[^>]*>/)?.[0] ?? ''
  const width = head.match(/\bwidth\s*=\s*["']\s*([\d.]+)(px)?\s*["']/)?.[1] ?? head.match(/\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/)?.[1]
  return width === undefined ? undefined : Number(width)
}

interface Source {
  path: string
  text: string
}

/**
 * Every block an editor can add shows a picture in the block picker: `admin.images.thumbnail` (Payload 3; `imageURL`
 * before it, deprecated) on the Block, pointing at a picture of
 * it the site serves, one per block. Block slugs are read from the generated payload-types.ts (each `blockType`); a
 * block is this repo's own when its config is here: `slug: 'x'` in an object with `fields`, else a block factory's call
 * (`block('x', …)`, a function whose first parameter is `slug` and which returns a `Block` or something with
 * `fields`). A toolkit's blocks carry the toolkit's pictures.
 */
export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const code: Source[] = await Promise.all(codeOf(app).map(async path => ({ path, text: withoutComments((await co.read(path)) ?? '') })))
    const types = app.files.find(path => /(^|\/)payload-types\.ts$/.test(path))
    const usesBlocks = code.some(({ text }) => /\btype\s*:\s*['"]blocks['"]/.test(text))
    if (!types)
      return usesBlocks
        ? { fail: "the config has blocks fields, but payload-types.ts isn't committed, so its blocks can't be listed: run payload generate:types" }
        : { pass: 'no blocks' }
    const slugs = [...new Set([...((await co.read(types)) ?? '').matchAll(/\bblockType\s*:\s*'([^']+)'/g)].map(match => match[1]!))]

    // functions in the code, `function blockAdmin(…) { … }` or `const blockAdmin = (…) => …`: by their text, the helpers
    // that may build a block's `admin`; and the block factories among them, whose first parameter is `slug` and which
    // return a `Block` or something with `fields` (a route or a query that takes a collection's slug makes no block)
    const helpers = new Map<string, string>()
    const factories = new Set<string>()
    for (const { text } of code)
      for (const m of text.matchAll(/(?:function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(|const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:<[^>]*>)?\s*\()/g)) {
        const params = closing(text, m.index + m[0].length - 1)
        const body = params < 0 ? undefined : bodyOf(text, params)
        if (!body) continue
        const name = (m[1] ?? m[2])!
        helpers.set(name, text.slice(m.index, body.end))
        if (!/^\s*slug\b/.test(text.slice(m.index + m[0].length, params))) continue
        const fields = /\bfields\b\s*[:,}\n]/.test(text.slice(body.start, body.end))
        if (/^\s*:\s*(\w+\.)?Block\s*(&|$)/.test(body.type) || (fields && (kindOfType(body.type) ?? kindOfName(name)) !== 'collection')) factories.add(name)
      }
    const pictured = ({ object }: { object: string }) => thumbnailOf(object, helpers) !== undefined || /\bimageURL\s*:/.test(topLevel(object))
    /**
     * Where a block's config is: the object holding its slug and fields, or the factory call that makes it. A collection
     * of the same slug is never it. Of objects the code says are blocks, one without a picture is judged first; of those
     * it says nothing about, one with a picture is the block (a collection has none), then a factory's call.
     */
    const configOf = (slug: string): { source: Source; object?: string } | undefined => {
      const found = code.flatMap(source =>
        [...source.text.matchAll(new RegExp(`\\bslug\\s*:\\s*(['"\`])${escape(slug)}\\1`, 'g'))].flatMap(match => {
          const at = enclosing(source.text, match.index)
          return at && /\bfields\s*:/.test(at.object) ? [{ source, object: at.object, kind: kindOf(source.text, at.start, at.object) }] : []
        }),
      )
      const blocks = found.filter(({ kind }) => kind === 'block')
      if (blocks.length) return blocks.find(block => !pictured(block)) ?? blocks[0]
      const unsaid = found.filter(({ kind }) => !kind)
      const made = [...factories].map(name => new RegExp(`\\b${escape(name)}\\s*\\(\\s*(['"\`])${escape(slug)}\\1`))
      const source = code.find(({ text }) => made.some(call => call.test(text)))
      return unsaid.find(pictured) ?? (source ? { source } : unsaid[0])
    }
    const own = slugs.flatMap(slug => {
      const config = configOf(slug)
      return config ? [{ slug, ...config }] : []
    })
    if (own.length === 0) return { pass: slugs.length ? `the ${slugs.length} blocks come from a toolkit` : 'no blocks' }

    const prefix = app.root ? `${app.root}/` : ''
    /** Why a file isn't a picture of a block, or its content hash when it is one: its bytes are its identity. */
    const pictures = new Map<string, { problem?: string; hash?: string }>()
    const judge = async (file: string) => {
      const known = pictures.get(file)
      if (known) return known
      let verdict: { problem?: string; hash?: string }
      const bytes = co.files.includes(file) ? await co.bytes?.(file) : undefined
      if (!bytes) verdict = { problem: co.files.includes(file) ? 'unreadable' : 'no such file' }
      else if (!PICTURE.has(sniff(bytes))) verdict = { problem: `not a picture (${sniff(bytes)})` }
      else {
        const width = sniff(bytes) === 'svg' ? svgWidth(bytes) : imageSize(bytes)?.width
        if (width === undefined && sniff(bytes) === 'svg') verdict = { problem: 'an SVG with no width or viewBox' }
        else
          verdict = width !== undefined && width < MIN_WIDTH ? { problem: `${width}px wide, an icon rather than the block` } : { hash: String(Bun.hash(bytes)) }
      }
      pictures.set(file, verdict)
      return verdict
    }
    const served = (url: string) => (url.startsWith('/') ? `${prefix}public${url.split(/[?#]/)[0]}` : undefined)
    // `imageURL: \`/blocks/${slug}.webp\`` in a block factory: every slug the factory makes gets its own file
    const templates = code.flatMap(({ text }) => [...text.matchAll(/\bimageURL\s*:\s*`([^`]*\$\{[^}]+\}[^`]*)`/g)].map(match => match[1]!))

    const missing: string[] = []
    const broken: string[] = []
    /** blocks whose picture is made in code (a data URI): set, but its bytes can't be read without running it */
    const built: string[] = []
    const shown = new Map<string, string[]>()
    for (const { slug, source, object } of own) {
      let file: string | undefined
      let wrong: string | undefined
      const keys = object === undefined ? undefined : topLevel(object)
      const thumbnail = object === undefined ? undefined : thumbnailOf(object, helpers)
      if (thumbnail && 'built' in thumbnail) {
        built.push(slug)
        shown.set(`built:${thumbnail.built}`, [...(shown.get(`built:${thumbnail.built}`) ?? []), slug])
        continue
      }
      const literal = thumbnail?.url ?? keys?.match(/\bimageURL\s*:\s*(['"`])([^'"`]*)\1/)?.[2]
      const named = keys?.match(/\bimageURL\s*:\s*([A-Za-z_$][\w$]*)(\.src)?\b/)?.[1]
      if (literal !== undefined) {
        file = served(literal)
        if (!file) wrong = literal ? `${literal} is not a file the site serves` : 'imageURL is empty'
      } else if (named && named !== 'undefined') {
        // an imported picture: `import hero from './hero.png'`, `imageURL: hero.src`
        const from = source.text.match(new RegExp(`import\\s+${escape(named)}\\s+from\\s+['"]([^'"]+)['"]`))?.[1]
        const base = source.path.split('/').slice(0, -1).join('/')
        file = from?.startsWith('.') ? new URL(from, `file:///${base}/`).pathname.slice(1) : undefined
        if (!file) wrong = `imageURL: ${named} is not an imported picture`
      } else {
        for (const template of templates) {
          const candidates = [slug, kebab(slug)].flatMap(name => served(template.replace(/\$\{[^}]+\}/g, name)) ?? [])
          file = candidates.find(candidate => co.files.includes(candidate)) ?? file ?? candidates[0]
          if (file && co.files.includes(file)) break
        }
      }
      if (!file && !wrong) {
        missing.push(slug)
        continue
      }
      const verdict = file && !wrong ? await judge(file) : { problem: wrong }
      if (verdict.problem) broken.push(`${slug} (${file ?? source.path}: ${verdict.problem})`)
      else shown.set(verdict.hash!, [...(shown.get(verdict.hash!) ?? []), slug])
    }
    const shared = [...shown.values()].filter(many => many.length > 1).map(many => many.join(', '))
    const problems = [
      ...(missing.length
        ? [`${missing.length} of ${own.length} blocks have no picture in the block picker (admin.images.thumbnail, or imageURL): ${missing.join(', ')}`]
        : []),
      ...(broken.length ? [`imageURL is no picture the site serves: ${broken.join(', ')}`] : []),
      ...(shared.length ? [`blocks show the same picture, so the picker can't tell them apart: ${shared.join('; ')}`] : []),
    ]
    if (problems.length) return { fail: problems.join('; ') }
    const unmeasured = built.length ? `; ${built.length} of them made in code (a data URI), so their size wasn't measured` : ''
    return { pass: `all ${own.length} blocks show their own picture in the block picker${unmeasured}` }
  })
