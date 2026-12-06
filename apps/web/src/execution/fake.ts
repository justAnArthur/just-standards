// An executor that makes results up, the same ones every time: for end-to-end tests and local development. It never
// runs check code.
import { createHash } from 'node:crypto'
import { builtinPacks } from '../catalog/index.ts'
import type { CheckRequest, Executor } from './executor.ts'

/** The made-up verdict for one cell: mostly pass, some fail, a few errors, fixed by the asset and item. */
export function fakeState(asset: string, item: string): 'pass' | 'fail' | 'error' {
  const n = createHash('sha256').update(`${asset}:${item}`).digest()[0]! % 10
  return n < 6 ? 'pass' : n < 9 ? 'fail' : 'error'
}

export class FakeExecutor implements Executor {
  constructor(private readonly delayMs = 0) {}

  async run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    const packs = builtinPacks().filter(pack => request.business.packs.includes(pack.id))
    for (const asset of request.assets)
      for (const item of packs.flatMap(pack => pack.entries)) {
        if (signal?.aborted) return { exitCode: 130, stderr: 'stopped' }
        if (!item.applies_to.includes(asset.kind) || (request.items?.length && !request.items.includes(item.key))) continue
        if (this.delayMs) await sleep(this.delayMs)
        const state = fakeState(asset.id, item.key)
        await onLine(
          JSON.stringify({
            type: 'result',
            business: request.business.id,
            asset: asset.id,
            item: item.key,
            item_version: item.version,
            state,
            evidence: `fake: ${state} for ${asset.url ?? asset.repo ?? asset.id}`,
            checked_at: new Date().toISOString(),
            ms: 1,
          }),
        )
      }
    return { exitCode: 0, stderr: '' }
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
