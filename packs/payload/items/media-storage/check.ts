import type { Context } from 'just-standards/sdk'
import { codeOf, withoutComments } from 'just-standards/sdk/payload'
import { callArgs, perPayloadAppOrNa } from '../../apps.ts'

/** Payload's own adapters, and the published adapter for self-hosted Openinary. */
const ADAPTER = /^(@payloadcms\/(storage-[\w-]+|payload-cloud)|@justanarthur\/payload-storage-openinary)$/
/** The call that sets an adapter up: `s3Storage({…})`, `vercelBlobStorage({…})`, `openinaryStorage({…})`. */
const SETUP = /\w*Storage|openinary\w*/
/** Keys that hold where files go or the right to put them there. */
const WHERE = /\b(bucket|token|accessKeyId|secretAccessKey|apiKey|apiSecret|secret|connectionString|containerName|baseURL|url|endpoint)\s*:\s*([^,}\n]+)/g
const SECRETS = /^(token|secretAccessKey|apiKey|apiSecret|secret|connectionString)$/
const UPLOAD = /\bupload\s*:\s*(true|\{)/

/** The slugs of the upload collections: a file with `upload:` and its `slug`. */
function uploadSlugs(files: { path: string; code: string }[]) {
  return files
    .filter(file => UPLOAD.test(file.code))
    .flatMap(file => [...file.code.matchAll(/\bslug\s*:\s*['"]([\w-]+)['"]/g)].map(match => match[1] as string))
}

/** What keeps one adapter call from storing the upload collections: empty or literal credentials, no collection of ours, turned off. */
function problemsOf(block: string, slugs: string[]) {
  const problems: string[] = []
  if (/\benabled\s*:\s*false\b/.test(block)) problems.push('it is turned off (enabled: false)')
  const collections = block.match(/\bcollections\s*:\s*\{([^}]*)\}/)?.[1] ?? ''
  const stored = [...collections.matchAll(/['"]?([\w-]+)['"]?\s*:\s*(true|\{)/g)].map(match => match[1] as string)
  const missing = slugs.filter(slug => !stored.includes(slug))
  if (stored.length === 0) problems.push('it stores no collection')
  else if (missing.length) problems.push(`it doesn't store ${missing.join(', ')}`)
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
    const slugs = uploadSlugs(files)
    if (!files.some(file => UPLOAD.test(file.code))) return { na: 'no upload collection' }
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
    const results = calls.map(call => ({ call, problems: problemsOf(call.block, slugs) }))
    const good = results.find(result => result.problems.length === 0)
    if (good)
      return {
        pass: `uploads (${slugs.join(', ') || 'the upload collection'}) go through ${adapters.join(', ')}, configured from the environment in ${good.call.path}`,
      }
    return { fail: results.map(({ call, problems }) => `${call.path}: the storage adapter is set up but ${problems.join('; ')}`).join('; ') }
  })
