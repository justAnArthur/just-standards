import type { Context } from 'just-standards/sdk'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'
import { callArgs, constantsIn, listedUnder } from '../../apps.ts'

/** Code that reads the redirects collection. */
const READS = /\/api\/redirects\b|collection\s*:\s*(['"]redirects['"]|\w*REDIRECT\w*)|\bfindRedirects?\b/
/** Code that answers a request with a redirect: next/navigation, a proxy's NextResponse, or next.config's `redirects()`. */
const APPLIES =
  /\b(permanentRedirect|redirect)\s*\(|NextResponse\.redirect\s*\(|Response\.redirect\s*\(|\basync\s+redirects\s*\(|\bredirects\s*:\s*async\b|\bredirects\s*\(\s*\)\s*\{/
/** Where requests arrive: pages, layouts, route handlers, not-found, the proxy, next.config. */
const ENTRY = /(^|\/)(app\/.*\/)?(page|layout|route|not-found|default)\.(tsx|jsx|ts|js)$|(^|\/)(src\/)?(middleware|proxy)\.(ts|js)$|(^|\/)next\.config\.\w+$/

/** The URL path an app-router route handler serves: `app/(payload)/api/routing-table/route.ts` → `/api/routing-table`. */
function routePath(file: string) {
  const dir = file.match(/(?:^|\/)app\/(.*)\/route\.(?:ts|js)$/)?.[1]
  if (dir === undefined || /\[/.test(dir)) return undefined
  return `/${dir
    .split('/')
    .filter(part => !/^\(.*\)$/.test(part))
    .join('/')}`
}

interface File {
  path: string
  code: string
  exports: string[]
}

const exportsOf = (code: string) =>
  [...code.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\s+(\w+)|\bexport\s*\{([^}]*)\}/g)].flatMap(match =>
    match[1] ? [match[1]] : (match[2] as string).split(',').map(part => (part.split(/\s+as\s+/).pop() ?? '').trim()),
  )

/** Files that use one of `names`: call it, render it, or await it; definitions don't count. */
const users = (files: File[], names: string[], self: string) =>
  names.length === 0
    ? []
    : files.filter(
        file => file.path !== self && new RegExp(`(?<!function\\s+|const\\s+)\\b(${names.join('|')})\\s*\\(|<(${names.join('|')})[\\s/>]`).test(file.code),
      )

export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    if (!app.deps['@payloadcms/plugin-redirects']) return { fail: 'no redirects collection: @payloadcms/plugin-redirects is not set up' }
    const files: File[] = []
    for (const path of new Set([...codeOf(app), ...app.files.filter(path => /(^|\/)next\.config\.\w+$/.test(path))])) {
      const code = withoutComments((await co.read(path)) ?? '')
      files.push({ path, code, exports: exportsOf(code) })
    }
    const plugin = files.flatMap(file => callArgs(file.code, /redirectsPlugin/).map(call => ({ ...call, path: file.path })))
    if (plugin.length === 0) return { fail: '@payloadcms/plugin-redirects is installed, but no config calls redirectsPlugin()' }
    // the slugs may come through constants: \`collections: REDIRECT_TARGETS\`, \`[PAGES_SLUG, ...MORE]\`
    const named = constantsIn(files.map(file => file.code))
    const collections = plugin.find(call => listedUnder(call.block, 'collections', named).length > 0)
    if (!collections) return { fail: `${plugin[0]?.path}: redirectsPlugin() lists no collections to redirect to` }

    // a reader must reach a redirect, and that redirect a place where requests arrive: through the files that use them
    const readers = files.filter(file => READS.test(file.code) && !/redirectsPlugin\s*\(/.test(file.code))
    if (readers.length === 0) return { fail: 'a redirects collection exists, but no frontend code reads it, so its redirects never happen' }
    // a route handler is used over HTTP, not imported: its callers are the files that fetch its path, by a string or by
    // a constant holding it (`fetch(new URL(ROUTING_TABLE_PATH, origin))`)
    const fetchers = (route: File) => {
      const path = routePath(route.path)
      if (!path) return []
      const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const literal = new RegExp(`(['"\`])${escaped}\\1`)
      const holders = files.filter(file => file !== route && literal.test(file.code))
      const names = holders.flatMap(file =>
        [...file.code.matchAll(new RegExp(`\\bconst\\s+(\\w+)\\s*=\\s*(['"\`])${escaped}\\2`, 'g'))].map(match => match[1]!),
      )
      const named = names.length ? files.filter(file => file !== route && new RegExp(`\\b(${names.join('|')})\\b`).test(file.code)) : []
      return [...new Set([...holders, ...named])]
    }
    const upward = (start: File) => {
      const seen = new Set([start])
      let level = [start]
      for (let step = 0; step < 4; step++) {
        level = level.flatMap(file => [...users(files, file.exports, file.path), ...fetchers(file)]).filter(file => !seen.has(file))
        for (const file of level) seen.add(file)
      }
      return [...seen]
    }
    const appliers = files.filter(file => APPLIES.test(file.code))
    for (const reader of readers) {
      const reaching = upward(reader)
      for (const applier of reaching.filter(file => APPLIES.test(file.code))) {
        const entry = upward(applier).find(file => ENTRY.test(file.path))
        if (entry) return { pass: `the redirects collection is read in ${reader.path}, redirected in ${applier.path} and served from ${entry.path}` }
      }
      // an entry (the proxy) that gets the redirects through one helper and answers with them through another
      for (const entry of reaching.filter(file => ENTRY.test(file.path))) {
        const applier = appliers.find(file => users(files, file.exports, file.path).includes(entry))
        if (applier) return { pass: `the redirects collection is read in ${reader.path} and ${entry.path} answers with it through ${applier.path}` }
      }
    }
    return {
      fail: `${readers.map(file => file.path).join(', ')} read the redirects collection, but no page, proxy or next.config redirects() answers a request with it`,
    }
  })
