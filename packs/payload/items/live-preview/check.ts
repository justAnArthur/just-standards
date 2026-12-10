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

/** The slug of the nearest config object around `at` that has one: `{ slug: 'pages', admin: { livePreview } }`. */
function owner(code: string, at: number) {
  let candidate: string | undefined
  for (const match of code.slice(0, at).matchAll(/\bslug\s*:\s*(['"`])([^'"`]+)\1/g))
    // the slug's object still open at `at`: it encloses the livePreview
    if (openOf(code, match.index) !== -1 && openOf(code, match.index) + enclosing(code, match.index).length > at) candidate = match[2]
  return candidate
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
    for (const { path, text } of code) {
      for (const match of text.matchAll(BLOCK)) {
        const block = blockAt(text, match.index + match[0].length - 1)
        // a url (a function or a string) the admin can load, not an empty object
        if (!/\burl\s*(:|\(|,|\})/.test(block) || /\burl\s*:\s*(['"`])\s*\1/.test(block)) continue
        configs.push(path)
        const listed = [...listOf(block, 'collections'), ...listOf(block, 'globals')]
        // set on one collection's admin (no list): the collection whose config holds it
        const slug = listed.length ? undefined : owner(text, match.index)
        for (const name of slug ? [slug] : listed) previewed.add(name)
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
        for (const match of text.matchAll(new RegExp(`\\bslug\\s*:\\s*(['"\`])${escape(slug)}\\1`, 'g'))) {
          const config = enclosing(text, match.index)
          if (/\bfields\s*:/.test(config) && /\bdrafts\s*:\s*\{[^]*?\bautosave\s*:\s*(true|\{)/.test(config)) return true
        }
      // the versions table: `_<slug>_v`, or `_<dbName>_v` for a dbName set on that collection
      const names = new Set([snake(slug)])
      for (const { text } of code)
        for (const match of text.matchAll(/\bdbName\s*[:=]\s*(['"`])(\w+)\1/g)) {
          const line = text.slice(text.lastIndexOf('\n', match.index) + 1, text.indexOf('\n', match.index))
          const config = enclosing(text, match.index)
          if (new RegExp(`\\b${escape(slug)}\\b`).test(line) || new RegExp(`\\bslug\\s*:\\s*(['"\`])${escape(slug)}\\1`).test(config)) names.add(match[2]!)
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
