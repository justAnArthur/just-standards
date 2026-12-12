// What every scan endpoint answers with: never cached or indexed (a result is private to its link), and a refusal as
// `{ error, limit? }` with its status.
import type { ScanRefused } from '../../../src/scans/index.ts'

export const PRIVATE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' }

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...PRIVATE, ...headers } })

export const refused = (error: ScanRefused) =>
  json(
    { error: error.message, ...(error.limit ? { limit: error.limit } : {}) },
    error.status,
    error.retryAfter ? { 'retry-after': String(error.retryAfter) } : {},
  )

export const notFound = () => json({ error: 'no scan at this link: it may have expired (results are kept 30 days)' }, 404)
