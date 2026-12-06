import type { Context } from 'just-standards/sdk'
import { configText, lines } from 'just-standards/sdk/next'
import { perAppOrNa } from '../../apps.ts'
import { segmentHits } from './segment-config.ts'
import { useCacheHits } from './use-cache.ts'

const CACHE_COMPONENTS = /\b(cacheComponents|dynamicIO)\s*:\s*true\b/
const SHOWN = 6
const shown = (hits: string[]) => `${hits.slice(0, SHOWN).join(', ')}${hits.length > SHOWN ? ` and ${hits.length - SHOWN} more` : ''}`

/**
 * With cacheComponents on: no route segment config or empty generateStaticParams in app/, and every 'use cache' scope
 * async and free of request reads, helpers included. Without it the item doesn't apply.
 */
export default (ctx: Context) =>
  perAppOrNa(ctx, async (app, co) => {
    if (lines(await configText(app, co), CACHE_COMPONENTS).length === 0) return { na: 'cacheComponents is off' }
    const cache = await useCacheHits(app, co)
    const hits = [...(await segmentHits(app, co)), ...cache.hits]
    if (hits.length > 0) return { fail: `cacheComponents is on, and this fails at build or request time: ${shown(hits)}` }
    return {
      pass: `cacheComponents is on: no route segment config in app/, and ${cache.scopes} 'use cache' scopes, all async, none reading cookies() or headers()`,
    }
  })
