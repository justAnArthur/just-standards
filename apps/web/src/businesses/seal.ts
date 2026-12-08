// Sealing a website's bypass secret: AES-256-GCM under a key derived from ASSET_SECRETS_KEY, bound (as additional
// authenticated data) to its asset and the exact URL it was set for. A sealed value opens only for that asset at that
// URL: moved to another row, or left behind when the website's URL changes by any path, it is no secret at all.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { type Env, env, isProduction } from '../env/index.ts'

/** The key off production when ASSET_SECRETS_KEY is unset: local development and tests, never a deployment. */
const DEV_KEY = 'just-standards-dev-asset-secrets-not-for-deployments'
/** v2: bound to the asset and its URL. A v1 value (bound to the asset alone) opens no more: it is set again. */
const VERSION = 'v2'

/** The AES key, derived (HKDF-SHA256) from ASSET_SECRETS_KEY; production without it has none. */
function keyOf(e: Env): Buffer {
  const material = e.ASSET_SECRETS_KEY ?? (isProduction(e) ? undefined : DEV_KEY)
  if (!material) throw new Error('ASSET_SECRETS_KEY is not set: this deployment cannot keep or read a website’s bypass secret')
  return Buffer.from(hkdfSync('sha256', material, 'just-standards', 'asset secrets v1', 32))
}

/** What a sealed value is bound to: the asset, and the URL it was set for. */
const boundTo = (assetId: string, url: string) => Buffer.from(JSON.stringify([assetId, url]))

/**
 * What a secret was sealed for, as stored beside it: SHA-256 of the asset and the URL. Not secret (the URL is public),
 * and needs no key: a page compares it to tell whether the secret is set for the website's URL now.
 */
export const sealedFor = (assetId: string, url: string) => createHash('sha256').update(boundTo(assetId, url)).digest('hex')

/** Whether a stored secret is set for the website's URL now, by its `sealedFor` hash: no key, no decryption. */
export const setForUrl = (urlHash: string | null, assetId: string, url: string | null) => !!urlHash && !!url && urlHash === sealedFor(assetId, url)

/**
 * Whether a stored secret would open for `assetId` at `url` with this deployment's key. Anything else (stale, sealed
 * for another URL, an older version, changed, or no key here) is false: such a secret is none.
 */
export function opens(stored: string, assetId: string, url: string | null, e: Env = env()) {
  try {
    return opened(stored, assetId, url, e) !== undefined
  } catch {
    return false
  }
}

/** `value`, sealed for `assetId` at `url`. */
export function seal(value: string, assetId: string, url: string, e: Env = env()): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyOf(e), iv)
  cipher.setAAD(boundTo(assetId, url))
  const sealed = Buffer.concat([cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return [VERSION, iv.toString('base64url'), sealed.toString('base64url')].join('.')
}

/** The value of a stored secret that no longer opens: sealed for another asset or URL, an older version, or changed. */
export class StaleSecret extends Error {}

/**
 * What `seal` sealed for `assetId` at `url`. Throws StaleSecret when it was sealed for another asset or URL, in an
 * older version, or was changed; throws a plain Error when this deployment has no key.
 */
export function unseal(stored: string, assetId: string, url: string, e: Env = env()): string {
  const key = keyOf(e)
  const [version, iv, sealed] = stored.split('.')
  if (version !== VERSION || !iv || !sealed) throw new StaleSecret('not a sealed secret of this version')
  const bytes = Buffer.from(sealed, 'base64url')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
    decipher.setAAD(boundTo(assetId, url))
    decipher.setAuthTag(bytes.subarray(bytes.length - 16))
    return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8')
  } catch {
    throw new StaleSecret('sealed for another asset, URL or key, or changed')
  }
}

/** The secret if it opens for `assetId` at `url`; undefined when it is stale. A missing key still throws. */
export function opened(stored: string, assetId: string, url: string | null, e: Env = env()): string | undefined {
  if (!url) return undefined
  try {
    return unseal(stored, assetId, url, e)
  } catch (error) {
    if (error instanceof StaleSecret) return undefined
    throw error
  }
}
