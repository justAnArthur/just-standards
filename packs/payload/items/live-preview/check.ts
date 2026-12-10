import type { Context } from 'just-standards/sdk'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const BLOCK = /\blivePreview\s*:\s*\{/g
/** The frontend half: the page refreshes when the editor saves, or renders the draft data as it is typed. */
const FRONTEND = /\b(RefreshRouteOnSave|useLivePreview)\b/

/** The `{…}` after `livePreview:` at `open`, by brace depth. */
function blockAt(code: string, open: number) {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++
    else if (code[i] === '}' && --depth === 0) return code.slice(open, i + 1)
  }
  return code.slice(open)
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const snake = (slug: string) =>
  slug
    .replace(/-/g, '_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
const listOf = (block: string, key: string) =>
  [...(block.match(new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`))?.[1] ?? '').matchAll(/(['"`])([^'"`]+)\1/g)].map(match => match[2]!)

/** Where the `{…}` that encloses `at` opens, or -1. */
function openOf(code: string, at: number) {
  let depth = 0
  for (let i = at; i >= 0; i--) {
    if (code[i] === '}') depth++
    else if (code[i] === '{' && depth-- === 0) return i
  }
  return -1
}

/** The `{…}` that encloses `at`: the config object a `slug:` key is in. */
const enclosing = (code: string, at: number) => {
  const open = openOf(code, at)
  return open === -1 ? '' : blockAt(code, open)
}

/** An object's own keys: everything nested deeper than its first level blanked out. */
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

/** String constants a file declares: `const SLUG = 'pages'`. */
const constantsOf = (text: string) =>
  new Map([...text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?=\s*(['"`])([^'"`$]+)\2/g)].map(m => [m[1]!, m[3]!] as const))

/** The slug of the nearest config object around `at` that has one: `{ slug: 'pages', admin: { livePreview } }`, or `slug: SLUG`. */
function owner(code: string, at: number, constants: Map<string, string>) {
  let candidate: string | undefined
  for (const match of code.slice(0, at).matchAll(/\bslug\s*:\s*(?:(['"`])([^'"`]+)\1|([A-Za-z_$][\w$]*))/g)) {
    const slug = match[2] ?? constants.get(match[3]!)
    // the slug's object still open at `at`: it encloses the livePreview
    if (slug && openOf(code, match.index) !== -1 && openOf(code, match.index) + enclosing(code, match.index).length > at) candidate = slug
  }
  return candidate
}

/**
 * The collections a livePreview at `at` belongs to: the config object around it, or, for a shared object
 * (`const admin = { livePreview }` spread into collections), the configs that use it.
 */
function ownersOf(code: { text: string }[], text: string, at: number, constants: Map<string, string>) {
  const own = owner(text, at, constants)
  if (own) return [own]
  let outer = openOf(text, at)
  for (let open = outer; open > 0; open = openOf(text, open - 1)) outer = open
  const name = outer > 0 ? text.slice(0, outer).match(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*$/)?.[1] : undefined
  if (!name) return []
  const owners = new Set<string>()
  for (const file of code)
    for (const use of file.text.matchAll(new RegExp(`(?<!const\\s+)\\b${escape(name)}\\b`, 'g'))) {
      const slug = owner(file.text, use.index, constants)
      if (slug) owners.add(slug)
    }
  return [...owners]
}

/**
 * Editors see their edit on the page as they type: livePreview has a url, and the frontend either renders the form's
 * state (useLivePreview) or reloads on each save (RefreshRouteOnSave), which happens as they type only when the
 * previewed collections' drafts autosave.
 */
export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const configs: string[] = []
    const previewed = new Set<string>()
    let frontend = ''
    let clientSide = false
    const code = await Promise.all(codeOf(app).map(async path => ({ path, text: withoutComments((await co.read(path)) ?? '') })))
    const constants = new Map(code.flatMap(({ text }) => [...constantsOf(text)]))
    for (const { path, text } of code) {
      for (const match of text.matchAll(BLOCK)) {
        const block = blockAt(text, match.index + match[0].length - 1)
        // a url (a function or a string) the admin can load, not an empty object
        if (!/\burl\s*(:|\(|,|\})/.test(block) || /\burl\s*:\s*(['"`])\s*\1/.test(block)) continue
        configs.push(path)
        const listed = [...listOf(block, 'collections'), ...listOf(block, 'globals')]
        // set on one collection's admin (no list): the collection whose config holds it
        for (const name of listed.length ? listed : ownersOf(code, text, match.index, constants)) previewed.add(name)
      }
      if (!frontend && FRONTEND.test(text)) frontend = path
      if (/\buseLivePreview\s*(<[^>]*>)?\s*\(/.test(text)) clientSide = true
    }
    if (configs.length === 0) return { fail: 'no livePreview with a url in the admin or collection config' }
    if (!app.deps['@payloadcms/live-preview-react'] && !app.deps['@payloadcms/live-preview'])
      return { fail: `${configs[0]} sets livePreview, but the frontend has no @payloadcms/live-preview-react to refresh the page` }
    if (!frontend) return { fail: `${configs[0]} sets livePreview, but no page renders RefreshRouteOnSave or useLivePreview, so the preview never updates` }
    // useLivePreview renders the form's state as it is typed, and needs no autosave
    if (clientSide) return { pass: `live preview is configured (${configs[0]}) and renders as the editor types (useLivePreview)` }
    if (previewed.size === 0) return { fail: `${configs[0]} sets livePreview without naming the collections it previews (collections: [...])` }

    // RefreshRouteOnSave reloads on a save: only drafts that autosave make that a save per pause in typing. A collection
    // autosaves when its own config says so, or (when a toolkit builds it) its versions table has the autosave column
    // Payload adds only for autosave.
    const migrations = await Promise.all(
      app.files.filter(path => /(^|\/)migrations\/[^/]+\.ts$/.test(path)).map(async path => withoutComments((await co.read(path)) ?? '')),
    )
    const autosaves = (slug: string) => {
      for (const { text } of code)
        for (const match of text.matchAll(/\bslug\s*:\s*(?:(['"`])([^'"`]+)\1|([A-Za-z_$][\w$]*))/g)) {
          if ((match[2] ?? constants.get(match[3]!)) !== slug) continue
          const config = enclosing(text, match.index)
          if (/\bfields\s*:/.test(config) && /\bdrafts\s*:\s*\{[^]*?\bautosave\s*:\s*(true|\{)/.test(config)) return true
        }
      // the versions table: `_<slug>_v`, or `_<dbName>_v` for a dbName set on that collection: a `dbName:` key in the
      // object holding its slug, or `pages.dbName = 'pg'` on a variable named for it (a toolkit's collection)
      const names = new Set([snake(slug)])
      const variable = slug.replace(/[-_](\w)/g, (_, char: string) => char.toUpperCase())
      for (const { text } of code) {
        for (const match of text.matchAll(/\bdbName\s*:\s*(['"`])(\w+)\1/g))
          if (new RegExp(`(^\\{|[{,]\\s*)slug\\s*:\\s*(['"\`])${escape(slug)}\\2`).test(topLevel(enclosing(text, match.index)))) names.add(match[2]!)
        for (const match of text.matchAll(/\(?\s*([A-Za-z_$][\w$]*)(?:\s+as\s+[^)]*\))?\.dbName\s*=\s*(['"`])(\w+)\2/g))
          if (match[1]!.toLowerCase() === variable.toLowerCase()) names.add(match[3]!)
      }
      return migrations.some(text =>
        [...names].some(name =>
          new RegExp(
            `(CREATE TABLE (IF NOT EXISTS )?"_${name}_v"\\s*\\([^;]*?"autosave" boolean)|(ALTER TABLE "_${name}_v" ADD COLUMN "autosave" boolean)`,
          ).test(text),
        ),
      )
    }
    const manual = [...previewed].filter(slug => !autosaves(slug))
    if (manual.length)
      return {
        fail: `the preview refreshes with RefreshRouteOnSave (${frontend}), but ${manual.join(', ')} ${manual.length === 1 ? "doesn't" : "don't"} autosave drafts (versions: { drafts: { autosave: { interval } } }), so the preview updates only when the editor saves`,
      }
    return {
      pass: `live preview is configured (${configs[0]}) and updates as the editor types: ${[...previewed].join(', ')} autosave drafts and ${frontend} refreshes on each save`,
    }
  })
