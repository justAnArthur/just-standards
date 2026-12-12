import type { Context } from 'just-standards/sdk'
import { perApp, versionOf } from 'just-standards/sdk/next'
import { asyncRequestHits } from './async-request.ts'
import { deprecatedHits } from './deprecated.ts'
import { removedHits } from './removed.ts'

const SHOWN = 6
const shown = (hits: string[]) => `${hits.slice(0, SHOWN).join(', ')}${hits.length > SHOWN ? ` and ${hits.length - SHOWN} more` : ''}`

/** Nothing the installed Next.js removed or deprecated is used, and the request APIs it made async are awaited. */
export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const version = await versionOf(app, co)
    const hits = [...(await removedHits(app, co, version)), ...(await asyncRequestHits(app, co, version)), ...(await deprecatedHits(app, co, version))]
    if (hits.length > 0) return { fail: `next ${version ?? '(latest)'}: ${shown(hits)}` }
    return { pass: `next ${version ?? '(latest)'}: nothing removed or deprecated in use, and params, searchParams, cookies() and headers() are awaited` }
  })
