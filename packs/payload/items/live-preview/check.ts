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

export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const configs: string[] = []
    let frontend = ''
    let clientSide = false
    let autosaveIn = ''
    for (const path of codeOf(app)) {
      const code = withoutComments((await co.read(path)) ?? '')
      for (const match of code.matchAll(BLOCK)) {
        const block = blockAt(code, match.index + match[0].length - 1)
        // a url (a function or a string) the admin can load, not an empty object
        if (/\burl\s*(:|\(|,|\})/.test(block) && !/\burl\s*:\s*(['"`])\s*\1/.test(block)) configs.push(path)
      }
      if (!frontend && FRONTEND.test(code)) frontend = path
      if (/\buseLivePreview\b/.test(code)) clientSide = true
      if (!autosaveIn && /\bautosave\s*:\s*(true|\{)/.test(code)) autosaveIn = path
    }
    if (configs.length === 0) return { fail: 'no livePreview with a url in the admin or collection config' }
    if (!app.deps['@payloadcms/live-preview-react'] && !app.deps['@payloadcms/live-preview'])
      return { fail: `${configs[0]} sets livePreview, but the frontend has no @payloadcms/live-preview-react to refresh the page` }
    if (!frontend) return { fail: `${configs[0]} sets livePreview, but no page renders RefreshRouteOnSave or useLivePreview, so the preview never updates` }
    // RefreshRouteOnSave reloads on a save: only drafts that autosave make that a save per pause in typing.
    // useLivePreview renders the form's state as it is typed, and needs no autosave.
    if (!clientSide) {
      const migrations = app.files.filter(path => /(^|\/)migrations\/[^/]+\.(ts|json)$/.test(path))
      let autosaves = Boolean(autosaveIn)
      for (const path of migrations) {
        if (autosaves) break
        // Payload adds an `autosave` column to a versions table only for drafts with autosave on
        if (/["']?autosave["']?\s+boolean|"name":\s*"autosave"/.test((await co.read(path)) ?? '')) autosaves = true
      }
      if (!autosaves)
        return {
          fail: `the preview refreshes with RefreshRouteOnSave (${frontend}), but no collection's drafts autosave (versions: { drafts: { autosave: { interval } } }), so it updates only when the editor saves`,
        }
    }
    return {
      pass: `live preview is configured (${configs[0]}) and updates as the editor types (${frontend}${clientSide ? ', useLivePreview' : ', drafts autosave'})`,
    }
  })
