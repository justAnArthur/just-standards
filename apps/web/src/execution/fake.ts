// An executor that makes results up, the same ones every time: for end-to-end tests and local development. It never
// runs check code.
import { createHash } from 'node:crypto'
import sample from 'just-standards/contract/sample-result.json' with { type: 'json' }
import { builtinPacks } from '../catalog/index.ts'
import type { CheckRequest, Executor, ScanRequest } from './executor.ts'

/** The made-up verdict for one cell: mostly pass, some fail, a few errors, fixed by the asset and item. */
export function fakeState(asset: string, item: string): 'pass' | 'fail' | 'error' {
  const n = createHash('sha256').update(`${asset}:${item}`).digest()[0]! % 10
  return n < 6 ? 'pass' : n < 9 ? 'fail' : 'error'
}

export class FakeExecutor implements Executor {
  constructor(private readonly delayMs = 0) {}

  async run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    // The cells the request expects; without them, every built-in item of its packs that applies.
    const cells =
      request.expected ??
      request.assets.flatMap(asset =>
        builtinPacks()
          .filter(pack => request.business.packs.includes(pack.id))
          .flatMap(pack => pack.entries)
          .filter(item => item.applies_to.includes(asset.kind))
          .map(item => ({ asset: asset.id, item: item.key, version: item.version })),
      )
    const byId = new Map(request.assets.map(asset => [asset.id, asset]))
    for (const { asset: assetId, item: key, version } of cells) {
      const asset = byId.get(assetId)
      if (!asset) continue
      if (signal?.aborted) return { exitCode: 130, stderr: 'stopped' }
      if (request.items?.length && !request.items.includes(key)) continue
      if (this.delayMs) await sleep(this.delayMs)
      const state = fakeState(asset.id, key)
      await onLine(
        JSON.stringify({
          type: 'result',
          business: request.business.id,
          asset: asset.id,
          item: key,
          item_version: version,
          state,
          evidence: `fake: ${state} for ${asset.url ?? asset.repo ?? asset.id}`,
          checked_at: new Date().toISOString(),
          ms: 1,
        }),
      )
    }
    return { exitCode: 0, stderr: '' }
  }

  /**
   * A scan made up from the frozen sample result (just-standards/contract/sample-result.json), the same every time: its findings as
   * the engine's results, one line each, then the sample itself for this URL and moment.
   */
  async scan(request: ScanRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    const checked_at = new Date().toISOString()
    const ENGINE_STATE = { met: 'pass', not_met: 'fail', manual: 'manual', couldnt_measure: 'error' } as const
    const lines = [
      ...sample.findings.map(finding => ({ item: finding.item, state: ENGINE_STATE[finding.state as keyof typeof ENGINE_STATE], evidence: finding.evidence })),
      ...sample.not_applicable.map(entry => ({ item: entry.item, state: 'na', evidence: entry.reason })),
    ]
    for (const { item, state, evidence } of lines) {
      if (signal?.aborted) return { exitCode: 130, stderr: 'stopped' }
      if (this.delayMs) await sleep(this.delayMs)
      await onLine(JSON.stringify({ type: 'result', business: 'scan', asset: 'site', item, item_version: 1, state, evidence, checked_at, ms: 1 }))
    }
    const label = sample.standard.label.replace(/\d{4}-\d{2}-\d{2}$/, checked_at.slice(0, 10))
    await onLine(JSON.stringify({ ...sample, url: request.url, checked_at, standard: { ...sample.standard, label } }))
    return { exitCode: 0, stderr: '' }
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
