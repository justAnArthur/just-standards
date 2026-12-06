import type { Context } from 'just-standards/sdk'
import { closing } from 'just-standards/sdk/next'
import { codeOf, withoutComments } from 'just-standards/sdk/payload'
import { callArgs, perPayloadAppOrNa } from '../../apps.ts'

/** Payload's own adapters, and the published adapter for self-hosted Openinary. */
const ADAPTER = /^(@payloadcms\/(storage-[\w-]+|payload-cloud)|@justanarthur\/payload-storage-openinary)$/
/** The call that sets an adapter up: `s3Storage({…})`, `vercelBlobStorage({…})`, `openinaryStorage({…})`. */
const SETUP = /\w*Storage|openinary\w*/
/** Keys that hold where files go or the right to put them there. */
const WHERE = /\b(bucket|token|accessKeyId|secretAccessKey|apiKey|apiSecret|secret|connectionString|containerName|baseURL|url|endpoint)\s*:\s*([^,}\n]+)/g
const SECRETS = /^(token|secretAccessKey|apiKey|apiSecret|secret|connectionString)$/
const UPLOAD = /\bupload\s*:\s*(true|\{)/g

/** The `{` of the object literal that holds `at`, or -1. */
function enclosingBrace(code: string, at: number) {
  let depth = 0
  for (let i = at - 1; i >= 0; i--) {
    const char = code[i]
    if (char === '}') depth++
    else if (char === '{') {
      if (depth === 0) return i
      depth--
    }
  }
  return -1
}

/** The `{…}` at `open`, with every nested `{…}` and `(…)` emptied: only its own keys are left (`[Media.slug]` stays). */
function ownKeys(code: string, open: number) {
  const end = closing(code, open)
  const block = code.slice(open + 1, end < 0 ? code.length : end)
  let out = ''
  for (let i = 0; i < block.length; i++) {
    const char = block[i] as string
    if (char === '{' || char === '(') {
      const inner = closing(block, i)
      out += char
      if (inner < 0) break
      i = inner - 1
    } else out += char
  }
  return out
}

/** The upload collections: each object literal with its own `upload:` key, by its own `slug`, and the variable it is assigned to. */
export function uploadCollections(code: string) {
  const found: { slug: string; name?: string }[] = []
  for (const match of code.matchAll(UPLOAD)) {
    const open = enclosingBrace(code, match.index)
    if (open < 0) continue
    const keys = ownKeys(code, open)
    const slug = keys.match(/(?:^|[,{\s])slug\s*:\s*['"]([\w-]+)['"]/)?.[1]
    if (!slug || !/(?:^|[,{\s])upload\s*:/.test(keys)) continue
    const name = code.slice(Math.max(0, open - 200), open).match(/\b(\w+)\s*(?::\s*[\w.<>]+\s*)?=\s*$/)?.[1]
    found.push({ slug, name })
  }
  return found
}

/** The collections an adapter call stores: its `collections` object's own keys, `[Media.slug]` resolved by `names`. */
export function storedBy(block: string, names: Map<string, string>) {
  const at = block.match(/\bcollections\s*:\s*\{/)
  if (at?.index === undefined) return { slugs: [], unresolved: 0 }
  const keys = ownKeys(block, at.index + at[0].length - 1)
  const slugs: string[] = []
  let unresolved = 0
  for (const [, computed, plain] of keys.matchAll(/(?:^|,)\s*(?:\[\s*([\w.]+)\s*\]|['"]?([\w-]+)['"]?)\s*:\s*(?:true|\{)/g)) {
    if (plain) slugs.push(plain)
    else {
      const slug = names.get((computed as string).replace(/\.slug$/, ''))
      if (slug) slugs.push(slug)
      else unresolved++
    }
  }
  return { slugs, unresolved }
}

/** What keeps one adapter call from storing anything: empty or literal credentials, turned off. */
function problemsOf(block: string) {
  const problems: string[] = []
  if (/\benabled\s*:\s*false\b/.test(block)) problems.push('it is turned off (enabled: false)')
  for (const [, key, raw] of block.matchAll(WHERE)) {
    const value = (raw as string).trim()
    if (/^(['"`])\s*\1$|^(undefined|null)$/.test(value)) problems.push(`${key} is empty`)
    else if (SECRETS.test(key as string) && /^['"`]/.test(value)) problems.push(`${key} is written in the code, not read from the environment`)
  }
  if (!/process\.env\.|\benv\(\)|\benv\.\w/.test(block)) problems.push('nothing in it comes from the environment (bucket, token, credentials)')
  return problems
}

export default (ctx: Context) =>
  perPayloadAppOrNa(ctx, async (app, co) => {
    const files: { path: string; code: string }[] = []
    for (const path of codeOf(app)) files.push({ path, code: withoutComments((await co.read(path)) ?? '') })
    if (!files.some(file => /\bupload\s*:\s*(true|\{)/.test(file.code))) return { na: 'no upload collection' }
    const collections = files.flatMap(file => uploadCollections(file.code))
    const slugs = [...new Set(collections.map(collection => collection.slug))]
    const names = new Map(collections.flatMap(collection => (collection.name ? [[collection.name, collection.slug] as const] : [])))
    const adapters = Object.keys(app.deps).filter(name => ADAPTER.test(name))
    if (adapters.length === 0)
      return {
        fail: 'an upload collection stores files on the server disk: no storage adapter (an @payloadcms/storage-* adapter, Payload Cloud, or an adapter such as the Openinary one)',
      }
    const disk = files.filter(file => /\bdisableLocalStorage\s*:\s*false\b/.test(file.code)).map(file => file.path)
    if (disk.length) return { fail: `${disk.join(', ')} keeps files on the server disk too (disableLocalStorage: false)` }
    if (files.some(file => /\bpayloadCloudPlugin\s*\(/.test(file.code))) return { pass: 'uploads go through Payload Cloud' }

    const calls = files.flatMap(file => callArgs(file.code, SETUP).map(call => ({ ...call, path: file.path })))
    if (calls.length === 0) return { fail: `${adapters.join(', ')} is installed but no code sets it up` }
    // each upload collection may have its own adapter (images in S3, documents in Blob): what the working ones store together counts
    const results = calls.map(call => ({ call, problems: problemsOf(call.block), stored: storedBy(call.block, names) }))
    const working = results.filter(result => result.problems.length === 0)
    const stored = new Set(working.flatMap(result => result.stored.slugs))
    const unresolved = working.reduce((sum, result) => sum + result.stored.unresolved, 0)
    const missing = slugs.filter(slug => !stored.has(slug))
    // a computed key nothing resolves (`[slugs.media]`) stands for one collection at most
    if (stored.size + unresolved > 0 && missing.length <= unresolved)
      return {
        pass: `uploads (${slugs.join(', ') || 'the upload collection'}) go through ${adapters.join(', ')}, configured from the environment in ${[...new Set(working.map(result => result.call.path))].join(', ')}`,
      }
    const failures = results
      .filter(result => result.problems.length > 0)
      .map(({ call, problems }) => `${call.path}: the storage adapter is set up but ${problems.join('; ')}`)
    if (working.length > 0)
      failures.push(stored.size + unresolved === 0 ? 'the storage adapter stores no collection' : `no working storage adapter stores ${missing.join(', ')}`)
    return { fail: failures.join('; ') }
  })
