import { start } from 'workflow/api'
import { db } from '../../../src/db/index.ts'
import { env } from '../../../src/env/index.ts'
import { executorKind } from '../../../src/execution/index.ts'
import { failScan, ScanRefused, scanWorkflow, settleAi, startScan } from '../../../src/scans/index.ts'
import { json, refused } from './http.ts'

export const dynamic = 'force-dynamic'

/** Starts an anonymous scan of `{ "url": "…" }`: 202 with its link's id, or a refusal (src/scans/README.md). */
export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > 8 * 1024) return json({ error: 'the request is too large' }, 413)
  const body = (await request.json().catch(() => ({}))) as { url?: unknown }
  const e = env()
  try {
    const database = await db().catch(error => {
      console.error('anonymous scan refused: the database could not be opened', error)
      throw new ScanRefused(503, "scans can't start right now: try again in a few minutes")
    })
    const scan = await startScan(database, { url: body?.url, headers: request.headers }, e)
    try {
      await start(scanWorkflow, [scan.id, executorKind(e)])
    } catch (error) {
      // a scan whose workflow never started is failed, and its AI reservation given back
      console.error('anonymous scan: its workflow did not start', error)
      await failScan(database, scan.id, "the scan couldn't start")
      await settleAi(database, scan.id)
      throw new ScanRefused(503, "scans can't start right now: try again in a few minutes")
    }
    return json({ id: scan.token, state: 'queued', status: `/api/scans/${scan.token}`, result: `/api/scans/${scan.token}/result` }, 202)
  } catch (error) {
    if (error instanceof ScanRefused) return refused(error)
    throw error
  }
}
